import { boundTab, composer, embedded, emptyHint, mayTakeFocus, onboardRoot, pageChip, postToHost, pageChipLabel, presetNav, queue, queueList, resumeKeyPromise, sendButton, sidePanel, thread } from './panel-dom.js';
import { cancelClaimedContext, hasPendingClaims, hasUnclaimedContext, renderContext } from './panel-composer.js';
import { appendToComposer } from './panel-user-actions.js';
import { listConversations } from './history-store.js';
import { adoptStored, openConversation, sendFollowUp } from './panel-history.js';
import { t } from './i18n.js';
import { matchSlash } from './skills.js';
import { runSkill } from './panel-bar.js';
import { setBusy } from './panel-messages.js';
import { flushClaims } from './panel-claim.js';
import { isRewinding, leaveDeletedChat } from './panel-persist.js';
import { state } from './panel-state.js';

const pendingSubmits = new Set();
const submitsEnded = new Set();
let backgroundPort = null;

document.addEventListener('visibilitychange', () => {
  backgroundPort?.postMessage({ type: 'panel-visibility', visible: document.visibilityState === 'visible' });
});

/**
 * Register this panel with the service worker, reconnecting whenever the worker restarts.
 * @returns {Promise<void>}
 */
export async function connectToBackground () {
  const { id: windowId } = await chrome.windows.getCurrent();
  const port = chrome.runtime.connect({ name: 'margin-panel' });
  backgroundPort = port;
  port.postMessage({ type: 'panel-ready', windowId, embedded, tab: boundTab, visible: document.visibilityState === 'visible' });
  port.onMessage.addListener((message) => {
    if (message?.type === 'close' && message.confirm !== undefined) {
      port.postMessage({ type: 'confirm-close', confirm: message.confirm, visible: document.visibilityState === 'visible' });
    } else if (message?.type === 'close') {
      closePanel(false);
    }
  });
  port.onDisconnect.addListener(() => {
    backgroundPort = null;
    connectToBackground();
  });
}

/**
 * Close the side panel at once, or ask the page to slide the in-page sidebar away.
 * @param {boolean | Event} [announce] false when the worker asked for the close, so it already knows
 */
export function closePanel (announce) {
  if (announce !== false) {
    backgroundPort?.postMessage({ type: 'panel-closing' });
  }
  if (embedded) {
    postToHost({ type: 'margin:close' });

    return;
  }
  if (sidePanel && globalThis.browser?.sidebarAction) {
    globalThis.browser.sidebarAction.close().catch(() => window.close());

    return;
  }
  window.close();
}

/**
 * Remember which conversation this tab shows, so the in-page sidebar reopens it after navigation.
 * @param {string | null} conversationId
 * @returns {Promise<void>}
 */
export async function rememberConversation (conversationId) {
  const resumeKey = await resumeKeyPromise;
  if (!resumeKey) {
    return;
  }
  if (conversationId) {
    await chrome.storage.session.set({ [resumeKey]: conversationId });
  } else {
    await chrome.storage.session.remove(resumeKey);
  }
}

/**
 * Wake what waits for the pending submits once none is left; the delay lets the last one start its request first.
 */
function notePendingSubmits () {
  if (pendingSubmits.size === 0) {
    submitsEnded.forEach((wake) => setTimeout(wake));
    submitsEnded.clear();
  }
}

/**
 * Reopen the conversation this tab showed before it navigated, unless the user started another one while it was read.
 * A question that still waits for its files goes first; the conversation comes back when none of them is sent.
 * @returns {Promise<void>}
 */
export async function resumeConversation () {
  const { threadResets } = state;
  const resumeKey = await resumeKeyPromise;
  if (!resumeKey) {
    return;
  }
  const { [resumeKey]: conversationId } = await chrome.storage.session.get(resumeKey);
  const stored = conversationId && (await listConversations()).find((candidate) => candidate.id === conversationId);
  const isFree = () => !state.conversation && !state.activeRequest && !state.draining && state.threadResets === threadResets;
  if (!stored || !isFree()) {
    return;
  }
  if (pendingSubmits.size === 0) {
    await openConversation(stored, { keepsView: true });

    return;
  }
  await new Promise((resolve) => submitsEnded.add(resolve));
  if (isFree()) {
    await resumeConversation();
  }
}

/**
 * Pick up turns another surface saved to the conversation this panel shows, while no reply is in flight.
 * @param {chrome.storage.StorageChange | undefined} change
 * @returns {Promise<void>}
 */
export async function syncConversation (change) {
  if (state.activeRequest) {
    return;
  }
  if (!state.conversation) {
    await resumeConversation();

    return;
  }
  if (!change) {
    return;
  }
  const stored = change.newValue?.find((candidate) => candidate.id === state.conversation.id);
  if (stored) {
    if (stored.updatedAt > state.conversation.updatedAt) {
      await adoptStored(stored);
    }
  } else if (change.oldValue?.some((candidate) => candidate.id === state.conversation.id) && !isRewinding(state.conversation.id)) {
    leaveDeletedChat();
    clearQueue();
  }
}

/**
 * Tell whether the setup card is on screen and blocking the chat controls.
 * @returns {boolean}
 */
export function isOnboardingLocked () {
  return Boolean(state.onboardingShown && !emptyHint.hidden && !onboardRoot.hidden);
}

/**
 * Lock presets and composer while the setup card is on screen, and hand focus to the card.
 */
export function syncOnboardingLock () {
  const locked = isOnboardingLocked();
  composer.inert = locked || Boolean(state.readOnly);
  presetNav.inert = locked;
  presetNav.classList.toggle('is-inert', locked);
  state.promptInput?.editor.setEditable(!locked, false);
  for (const button of presetNav.querySelectorAll('.preset, .preset-run, .preset-open')) {
    button.disabled = locked || (Boolean(state.activeRequest) && !button.classList.contains('preset-open'));
  }
  updateSendState();
  if (locked && mayTakeFocus() && (!document.activeElement || document.activeElement === document.body || composer.contains(document.activeElement) || presetNav.contains(document.activeElement))) {
    onboardRoot.querySelector('input, button, a')?.focus({ preventScroll: true });
  }
}

/**
 * Enable the send button only when there is text to send or a reply to stop.
 */
export function updateSendState () {
  const locked = isOnboardingLocked();
  const hasDraft = !state.promptInput.isEmpty || hasUnclaimedContext();
  const pending = Boolean(state.activeRequest) || hasPendingClaims();
  document.body.classList.toggle('has-draft', hasDraft);
  document.body.classList.toggle('pending-submit', hasPendingClaims());
  if (hasDraft && document.body.classList.contains('busy')) {
    document.getElementById('prompt')?.setAttribute('aria-describedby', 'steer-hint');
  } else {
    document.getElementById('prompt')?.removeAttribute('aria-describedby');
  }
  sendButton.disabled = locked || (!pending && !hasDraft);
  sendButton.setAttribute('aria-label', t(!pending ? 'composer.send' : hasDraft ? 'composer.queue' : 'composer.stop'));
}

/**
 * Show the messages waiting for the current reply to finish; clicking one puts it back in the composer.
 */
export function renderQueue () {
  queueList.replaceChildren(...queue.map(({ text, items }, index) => {
    const row = document.createElement('div');
    row.className = 'queued';
    row.dataset.index = String(index);
    row.innerHTML = '<span class="queued-label"></span><span class="queued-text"></span><button type="button" class="queued-now"></button><button type="button" class="queued-edit"></button><button type="button" class="queued-remove"></button>';
    row.querySelector('.queued-label').textContent = t('queue.label', { n: index + 1 });
    row.querySelector('.queued-text').textContent = items.length ? `${text} · ${t('queue.withContext', { n: items.length })}` : text;
    row.querySelector('.queued-now').textContent = t('queue.now');
    row.querySelector('.queued-now').setAttribute('aria-label', t('queue.nowLabel', { text }));
    row.querySelector('.queued-edit').textContent = t('queue.edit');
    row.querySelector('.queued-remove').textContent = '×';
    row.querySelector('.queued-remove').setAttribute('aria-label', t('queue.remove'));

    return row;
  }));
  queueList.hidden = queue.length === 0;
}

/**
 * Remember a submit until its file reads end, so a deleted chat can hand it back to the composer.
 * @param {string} question
 * @param {{ cancel: (keepChips?: boolean) => void }} claim
 * @returns {() => void} forgets the submit
 */
export function trackPendingSubmit (question, claim) {
  const submit = { question, claim };
  pendingSubmits.add(submit);

  return () => {
    pendingSubmits.delete(submit);
    notePendingSubmits();
  };
}

/**
 * Move submits still waiting on file reads back into the composer with their chips, so none goes to another chat.
 */
export function returnPendingSubmits () {
  if (pendingSubmits.size === 0 || !state.promptInput) {
    return;
  }
  state.submitEpoch = (state.submitEpoch ?? 0) + 1;
  for (const { question, claim } of pendingSubmits) {
    if (question) {
      appendToComposer(question);
    }
    claim.cancel(true);
  }
  pendingSubmits.clear();
  notePendingSubmits();
  renderContext();
}

/**
 * Cancel pending submits waiting on file reads without touching already-queued messages.
 */
export function cancelPendingSubmits () {
  const wasWaiting = hasPendingClaims();
  state.submitEpoch = (state.submitEpoch ?? 0) + 1;
  pendingSubmits.clear();
  notePendingSubmits();
  cancelClaimedContext();
  updateSendState();
  if (wasWaiting) {
    flushClaims();
  }
}

/**
 * Drop every queued message and hide the queue list.
 */
export function clearQueue () {
  cancelPendingSubmits();
  queue.length = 0;
  renderQueue();
}

/**
 * Stop the reply in flight and drop everything waiting behind it.
 */
export function stopAll () {
  clearQueue();
  state.activeRequest?.abort();
}

/**
 * Put a message at the front of the queue and stop the running reply, so the message goes next.
 * @param {{ text: string, items: Array<object> }} entry
 */
export function steerNow (entry) {
  queue.unshift(entry);
  renderQueue();
  state.activeRequest?.abort(Object.assign(new DOMException('Steered', 'AbortError'), { steer: true }));
  runExclusive(async () => {});
}

/**
 * Run a typed message as a slash skill when it names one, or as a follow-up question.
 * @param {{ text: string, items: Array<object> }} entry
 * @returns {Promise<void>}
 */
function runEntry ({ text, items }) {
  const called = matchSlash(text, state.skills);

  return called ? runSkill(called.skill, called.note, items) : sendFollowUp(text, items);
}

/**
 * Run one request and then every message queued behind it, unless another request already holds the panel.
 * @param {() => Promise<unknown>} task
 * @returns {Promise<boolean>} false when the panel was busy and the task did not run.
 */
export async function runExclusive (task) {
  if (state.activeRequest || state.draining) {
    return false;
  }
  state.draining = true;
  const failures = [];
  const attempt = async (step) => {
    try {
      await step();
    } catch (error) {
      failures.push(error);
    }
  };
  try {
    await attempt(task);
    for (let next = queue.shift(); next; next = queue.shift()) {
      renderQueue();
      await attempt(() => runEntry(next));
    }
  } finally {
    state.draining = false;
  }
  await flushClaims();
  if (failures.length) {
    throw failures[0];
  }

  return true;
}

/**
 * Send a message now, or queue it while a reply is running, then work through the queue in order.
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function submitText (text, items = []) {
  if (state.readOnly) {
    return;
  }
  if (!await runExclusive(() => runEntry({ text, items }))) {
    queue.push({ text, items });
    renderQueue();
  }
}

/**
 * Mark the panel busy before page reading starts, so stop works during it too.
 * @returns {AbortController}
 */
export function beginRequest () {
  state.activeRequest = new AbortController();
  setBusy(true);

  return state.activeRequest;
}

/**
 * Clear the busy state of a request that ended before a reply started.
 * @param {AbortController} controller
 */
export function endRequest (controller) {
  if (state.activeRequest === controller) {
    state.activeRequest = null;
    setBusy(false);
  }
}

/**
 * Scroll the thread to the bottom when the user has not scrolled away, leaving the setup card at its top.
 */
export function followBottom () {
  if (state.stickToBottom && !isOnboardingLocked() && !(performance.now() < state.holdScrollUntil)) {
    thread.scrollTop = thread.scrollHeight;
  }
}

/**
 * Show the page a conversation is about in the toolbar.
 * @param {string} title
 * @param {string} url
 */
export function setPageChip (title, url) {
  const label = title || t('app.noPage');
  if (pageChipLabel.textContent !== label) {
    pageChipLabel.classList.remove('changed');
    void pageChipLabel.offsetWidth;
    pageChipLabel.classList.add('changed');
  }
  pageChipLabel.textContent = label;
  pageChip.title = url ?? '';
}
