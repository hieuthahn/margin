import { boundTab, claimButton, contextItems, queue, readOnlyBar, thread } from './panel-dom.js';
import { announceHandoffWait, HANDOFF_SAVE_WAIT_MS, holdsClaim, onClaimWanted, releaseClaim, takeClaim, tryClaim } from './conversation-claim.js';
import { hasPendingSave, listConversations, whenSavesSettle } from './history-store.js';
import { appendMessage } from './panel-messages.js';
import { adoptStored, resetThread } from './panel-history.js';
import { hasPendingClaims, renderContext } from './panel-composer.js';
import { appendToComposer } from './panel-user-actions.js';
import { clearQueue, renderQueue, syncOnboardingLock } from './panel-session.js';
import { t } from './i18n.js';
import { state } from './panel-state.js';

const WRITE_CONTROLS = '.reply-rate, .quick-action, .suggestion, .user-retry, .user-edit, .assistant .task-check';
const leaving = new Set();
let yieldWanted = null;
let yieldRequester = null;
const claiming = new Map();
let settlingHandoff = null;
let conflictWanted = false;

/**
 * Disable or enable every control of the thread that would change the conversation.
 */
export function applyReadOnly () {
  for (const control of thread.querySelectorAll(WRITE_CONTROLS)) {
    control.disabled = Boolean(state.readOnly);
  }
}

/**
 * Move the messages queued behind a reply into the composer, so a panel that may no longer write loses none of them.
 */
export function returnQueueToComposer () {
  if (queue.length === 0 || !state.promptInput) {
    return;
  }
  for (const { text, items } of queue.splice(0)) {
    appendToComposer(text);
    contextItems.push(...items.filter((item) => !contextItems.includes(item)));
  }
  renderContext();
  renderQueue();
}

/**
 * Show this panel's conversation read-only with a Continue here control, or as writable.
 * @param {boolean} readOnly
 */
export function setReadOnly (readOnly) {
  state.readOnly = readOnly;
  if (readOnly) {
    returnQueueToComposer();
  }
  document.body.classList.toggle('read-only', readOnly);
  readOnlyBar.hidden = !readOnly;
  claimButton.disabled = false;
  claimButton.textContent = t('claim.continue');
  syncOnboardingLock();
  applyReadOnly();
}

/**
 * Claim the conversation this panel just opened or created, turning read-only when another panel writes it.
 * A panel of the same page tab hands its claim over, because the user just opened this one.
 * A chat this panel just created is held by nobody else, so sending stays open meanwhile.
 * @param {{ id: string }} conversation
 * @param {{ created?: boolean }} [options] created is true for a chat that was never stored
 * @returns {Promise<boolean>} whether this panel may write it
 */
export async function acquireConversation (conversation, { created = false } = {}) {
  leaving.delete(conversation.id);
  const waiting = !created;
  if (waiting) {
    claiming.set(conversation.id, (claiming.get(conversation.id) ?? 0) + 1);
  }
  try {
    const owned = await tryClaim(conversation.id, boundTab ?? undefined);
    if (state.conversation?.id !== conversation.id) {
      if (owned) {
        releaseClaim(conversation.id);
      }

      return false;
    }
    setReadOnly(!owned);

    return owned;
  } finally {
    const remaining = (claiming.get(conversation.id) ?? 1) - 1;
    if (waiting && remaining > 0) {
      claiming.set(conversation.id, remaining);
    } else {
      claiming.delete(conversation.id);
    }
  }
}

/**
 * Tell whether this panel still waits to learn if it may write the conversation it shows.
 * @returns {boolean}
 */
export function isClaiming () {
  return claiming.has(state.conversation?.id);
}

/**
 * Let go of a conversation once its reply, if any, has been saved.
 * @param {string | undefined} id
 */
export function leaveConversation (id) {
  if (!id) {
    return;
  }
  if (yieldWanted === id) {
    yieldWanted = null;
    yieldRequester = null;
  }
  leaving.add(id);
  if (!state.activeRequest) {
    releaseWhenSaved(id);
  }
  setReadOnly(false);
}

/**
 * Release a claim queued to leave once no save of it is pending, unless it was reacquired meanwhile.
 * The release waits a microtask, so reopening the conversation in the same turn keeps its claim.
 * @param {string} id
 */
function releaseWhenSaved (id) {
  if (!hasPendingSave(id)) {
    queueMicrotask(() => {
      if (leaving.delete(id)) {
        releaseClaim(id);
      }
    });

    return;
  }
  whenSavesSettle(id).then(() => {
    if (leaving.has(id) && !state.activeRequest) {
      releaseWhenSaved(id);
    }
  });
}

/**
 * Wait until no save of the conversation is pending, or give up after the bound so a stuck save cannot stall a hand-off.
 * @param {string} id
 * @returns {Promise<void>}
 */
function settleSaves (id) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, HANDOFF_SAVE_WAIT_MS);
    const check = () => {
      if (hasPendingSave(id)) {
        whenSavesSettle(id).then(check);
      } else {
        clearTimeout(timer);
        resolve();
      }
    };
    check();
  });
}

/**
 * Re-read the conversation from storage, or leave it when another panel deleted it.
 * @returns {Promise<void>}
 */
async function refreshFromStorage () {
  const shown = state.conversation;
  const id = shown?.id;
  const fresh = id && (await listConversations()).find((candidate) => candidate.id === id);
  if (state.conversation !== shown) {
    return;
  }
  if (fresh) {
    await adoptStored(fresh);
  } else {
    resetThread();
  }
}

/**
 * Act on releases, handoffs and conflicts that waited for the running reply to finish.
 * A hand-off waits for the pending saves of the conversation, up to the bound, so the new writer reads them.
 * @param {string | null} [savesSettledFor] the conversation whose wait for pending saves is over
 * @returns {Promise<void>}
 */
export async function flushClaims (savesSettledFor = null) {
  if (state.activeRequest) {
    return;
  }
  for (const id of [...leaving]) {
    releaseWhenSaved(id);
  }
  const busyWithQueue = state.draining || queue.length > 0 || hasPendingClaims();
  const wanted = busyWithQueue ? null : yieldWanted;
  const waitsForSaves = savesSettledFor !== wanted && wanted && hasPendingSave(wanted) && state.conversation?.id === wanted && holdsClaim(wanted);
  if (waitsForSaves && settlingHandoff !== wanted) {
    settlingHandoff = wanted;
    announceHandoffWait(wanted, yieldRequester);
    settleSaves(wanted).then(() => {
      settlingHandoff = null;

      return flushClaims(wanted);
    });
  }
  const handoff = waitsForSaves ? null : wanted;
  if (!busyWithQueue && !waitsForSaves) {
    yieldWanted = null;
    yieldRequester = null;
  }
  if (handoff && state.conversation?.id === handoff && holdsClaim(handoff)) {
    releaseClaim(handoff);
    clearQueue();
    setReadOnly(true);
    await refreshFromStorage();
  }
  if (conflictWanted) {
    conflictWanted = false;
    await refreshFromStorage();
    if (state.conversation) {
      appendMessage('error', t('claim.conflict'));
    }
  }
}

/**
 * Turn read-only after storage refused a save, then show what storage holds once the reply is done.
 * @param {{ id: string }} conversation
 */
export function noteConflict (conversation) {
  if (state.conversation?.id !== conversation.id) {
    return;
  }
  releaseClaim(conversation.id);
  setReadOnly(true);
  conflictWanted = true;
  flushClaims();
}

/**
 * Take the claim back when the panel is shown again after a panel of its page tab took it.
 * @returns {Promise<void>}
 */
export async function reclaimOnShow () {
  const conversation = state.conversation;
  if (!state.readOnly || !conversation || state.activeRequest || !await acquireConversation(conversation)) {
    return;
  }
  await refreshFromStorage();
}

/**
 * Wait for the other panel to finish, take the claim and show the stored conversation as writable.
 * @returns {Promise<void>}
 */
async function continueHere () {
  const conversation = state.conversation;
  if (!conversation || claimButton.disabled) {
    return;
  }
  claimButton.disabled = true;
  claimButton.textContent = t('claim.waiting');
  await takeClaim(conversation.id);
  if (state.conversation?.id !== conversation.id) {
    releaseClaim(conversation.id);

    return;
  }
  await refreshFromStorage();
  if (state.conversation?.id === conversation.id) {
    setReadOnly(!holdsClaim(conversation.id));
  }
}

onClaimWanted((id, surface, from) => {
  if (surface !== undefined && surface !== boundTab) {
    return;
  }
  if (state.conversation?.id === id && holdsClaim(id)) {
    yieldWanted = id;
    if (surface !== undefined) {
      yieldRequester = from;
      if (settlingHandoff === id) {
        announceHandoffWait(id, from);
      }
    }
    flushClaims();
  }
});
claimButton.addEventListener('click', continueHere);
