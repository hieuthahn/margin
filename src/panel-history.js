import { buildChain, loadSettings, taskLabel } from './settings.js';
import { isNativeProvider } from './providers.js';
import { addReplyActions, appendMessage, attachUserActions, recordMessage } from './panel-messages.js';
import { showMessageContext } from './panel-composer.js';
import { beginRequest, clearQueue, endRequest, followBottom, isOnboardingLocked, rememberConversation, setPageChip, syncOnboardingLock } from './panel-session.js';
import { contextText, imageBlocks, itemSummary, makeItem, withAttachmentText } from './context-items.js';
import { chatBack, chatView, emptyHint, historyList, historySearch, historyToggle, historyView, itemsOfMessage, jumpButton, loadMarkdown, onboardRoot, optionsButton, replyRecords, settingsFrame, settingsView, thread } from './panel-dom.js';
import { describeActiveTab, wrapPageContent } from './prompts.js';
import { readActiveTab, runTurn } from './panel-turn.js';
import { currentLocale, t } from './i18n.js';
import { gatherMaterial } from './page-context.js';
import { hostOf } from './permissions.js';
import { createConversation, listConversations, removeConversation, restoreConversation, trackConversation } from './history-store.js';
import { acquireConversation, applyReadOnly, leaveConversation } from './panel-claim.js';
import { refreshPageTab, renderUsage } from './panel-bar.js';
import { youTubeVideoId } from './timestamps.js';
import { state } from './panel-state.js';

const UNDO_DELETE_MS = 8000;

/**
 * Tell whether the first provider for chat is a CLI that can resume this conversation, so page text need not be re-sent.
 * @returns {Promise<boolean>}
 */
export async function primaryKeepsSession () {
  const [primary] = buildChain(await loadSettings(), 'chat', state.modelOverride);

  return Boolean(primary && isNativeProvider(primary.provider)) && Object.values(state.conversation?.sessions ?? {}).some(Boolean);
}

/**
 * Send a follow-up question, attaching page text when the conversation is new.
 * @param {string} question
 * @returns {Promise<void>}
 */
export async function sendFollowUp (question, items = []) {
  state.stickToBottom = true;
  const questionElement = appendMessage('user', question);
  showMessageContext(questionElement, items);
  let conversation = state.conversation;
  const controller = beginRequest();
  try {
    const hasSession = await primaryKeepsSession();
    if (controller.signal.aborted) {
      if (questionElement.isConnected) {
        appendMessage('meta', t(controller.signal.reason?.steer ? 'chat.steered' : 'chat.stopped'));
      }

      return;
    }
    const extra = { context: items.map(itemSummary), contextText: contextText(items) };
    const withItems = (text) => {
      const images = imageBlocks(items);

      return images.length ? [...images, { type: 'text', text }] : text;
    };

    if (hasSession && conversation?.messages.some((message) => message.role === 'assistant')) {
      const recorded = await recordMessage('user', question, extra, conversation);
      if (!recorded || controller.signal.aborted) {
        if (!recorded && !state.readOnly && questionElement.isConnected) {
          resetThread();
        }

        return;
      }
      itemsOfMessage.set(recorded, items);
      if (questionElement.isConnected) {
        attachUserActions(questionElement, recorded);
      }
      const tabLine = state.pageExcluded ? '' : describeActiveTab(await readActiveTab());
      if (controller.signal.aborted) {
        if (questionElement.isConnected) {
          appendMessage('meta', t(controller.signal.reason?.steer ? 'chat.steered' : 'chat.stopped'));
        }

        return;
      }
      await runTurn(withItems([tabLine, extra.contextText, question].filter(Boolean).join('\n\n')), { profile: 'chat', useBrowserTools: true });

      return;
    }

    let content = [extra.contextText, question].filter(Boolean).join('\n\n');
    let origin = { title: question.slice(0, 80), url: '', preset: taskLabel('chat') };
    const active = () => !controller.signal.aborted && state.conversation === conversation;
    if (state.pageExcluded) {
      appendMessage('meta', t('chat.pageExcluded'));
    } else {
      try {
        const material = await gatherMaterial('page');
        if (active()) {
          setPageChip(material.title, material.url);
          content = [`${describeActiveTab({ title: material.title, url: material.url })}\n${wrapPageContent(material)}`, extra.contextText, question].filter(Boolean).join('\n\n');
          origin = { title: material.title, url: material.url, preset: taskLabel('chat') };
        }
      } catch (error) {
        if (!active()) {
          // noop
        } else if (error.siteAccess) {
          appendMessage('meta', t('chat.noSiteAccess', { host: hostOf(error.siteAccess) }));
        } else if (error.allSites) {
          appendMessage('meta', t('chat.tabHidden'));
        }
      }
    }
    if (!active()) {
      if (controller.signal.aborted && questionElement.isConnected) {
        appendMessage('meta', t(controller.signal.reason?.steer ? 'chat.steered' : 'chat.stopped'));
      }

      return;
    }
    if (!conversation) {
      conversation = createConversation(origin);
      state.conversation = conversation;
      rememberConversation(conversation.id);
      await acquireConversation(conversation);
    }
    const recorded = await recordMessage('user', question, extra, conversation);
    if (!recorded || controller.signal.aborted) {
      if (!recorded && !state.readOnly && questionElement.isConnected) {
        resetThread();
      }

      return;
    }
    itemsOfMessage.set(recorded, items);
    attachUserActions(questionElement, recorded);
    await runTurn(withItems(content), { profile: 'chat', useBrowserTools: true });
  } finally {
    endRequest(controller);
  }
}

/**
 * Clear the thread back to the empty state.
 */
export function resetThread () {
  chatBack.hidden = true;
  state.activeRequest?.abort();
  leaveConversation(state.conversation?.id);
  state.conversation = null;
  rememberConversation(null);
  state.stickToBottom = true;
  thread.replaceChildren(emptyHint);
  emptyHint.hidden = false;
  syncOnboardingLock();
  jumpButton.classList.remove('visible');
  setPageChip(t('app.newChat'), '');
  state.pageExcluded = false;
  refreshPageTab();
  state.onboarding.refresh();
}

/**
 * Add a button under an error that opens the free setup, for users with no working AI yet.
 * @param {HTMLElement} errorElement
 */
export function offerSetup (errorElement) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'error-setup';
  button.textContent = t('onboard.offer');
  button.addEventListener('click', () => {
    clearQueue();
    resetThread();
    onboardRoot.querySelector('button, input')?.focus();
  });
  (errorElement.querySelector('.error-actions') ?? errorElement).append(button);
}

/**
 * Paint every message of a conversation into the thread without clearing the queue or aborting an active request.
 * @param {import('./history-store.js').Conversation} conversation
 */
export async function renderConversationThread (conversation) {
  const { markdownToFragment, renderDiagrams } = await loadMarkdown();
  if (state.conversation !== conversation) {
    return;
  }
  thread.replaceChildren(emptyHint);
  emptyHint.hidden = conversation.messages.length > 0;
  setPageChip(conversation.title, conversation.url);
  const lastAssistant = conversation.messages.findLast((message) => message.role === 'assistant');
  for (const message of conversation.messages) {
    const element = appendMessage(message.role, message.role === 'assistant' ? '' : message.text, { animate: false });
    if (message.role === 'user') {
      const restored = itemsOfMessage.get(message) ?? withAttachmentText(message.context ?? [], message.contextText).map(makeItem);
      if (restored.length) {
        itemsOfMessage.set(message, restored);
      }
      showMessageContext(element, restored);
      attachUserActions(element, message);
    } else if (message.role === 'assistant') {
      const body = document.createElement('div');
      body.append(markdownToFragment(message.text, { timestamps: Boolean(youTubeVideoId(conversation.url ?? '')) }));
      element.append(body);
      replyRecords.set(element, message);
      addReplyActions(element, message.text, {
        providerLabel: message.provider,
        suggestions: message === lastAssistant ? message.suggestions : [],
        usage: message.usage ?? null,
      });
    }
  }
  renderDiagrams(thread).catch(() => {});
  applyReadOnly();
  followBottom();
  renderUsage();
}

/**
 * Show a conversation read from storage in place of the one in memory, keeping the queue and the active request.
 * @param {import('./history-store.js').Conversation} stored
 * @returns {Promise<void>}
 */
export async function adoptStored (stored) {
  const conversation = structuredClone(stored);
  conversation.sessions ??= stored.sessionId ? { claude: stored.sessionId } : {};
  state.conversation = conversation;
  trackConversation(conversation);
  await renderConversationThread(conversation);
}

/**
 * Show a stored conversation in the chat view so it can be continued.
 * @param {import('./history-store.js').Conversation} stored
 */
export async function openConversation (stored) {
  clearQueue();
  resetThread();
  rememberConversation(stored.id);
  const rendered = adoptStored(stored);
  await acquireConversation(stored);
  await rendered;
  showView('chat');
  state.stickToBottom = true;
  followBottom();
}

/**
 * Format a timestamp as a short Vietnamese relative time.
 * @param {number} timestamp
 * @returns {string}
 */
export function formatRelativeTime (timestamp) {
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) {
    return t('time.justNow');
  }
  if (minutes < 60) {
    return t('time.minutesAgo', { n: minutes });
  }
  if (minutes < 24 * 60) {
    return t('time.hoursAgo', { n: Math.round(minutes / 60) });
  }

  return new Date(timestamp).toLocaleDateString(currentLocale(), { day: 'numeric', month: 'short' });
}

/**
 * Name the day group a timestamp belongs to.
 * @param {number} timestamp
 * @returns {string}
 */
export function dayGroup (timestamp) {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  if (timestamp >= startOfToday) {
    return t('group.today');
  }
  if (timestamp >= startOfToday - 86400000) {
    return t('group.yesterday');
  }
  if (timestamp >= startOfToday - 7 * 86400000) {
    return t('group.week');
  }

  return t('group.older');
}

/**
 * Build one history row.
 * @param {import('./history-store.js').Conversation} stored
 * @returns {HTMLElement}
 */
export function buildHistoryItem (stored) {
  const row = document.createElement('div');
  row.className = 'history-row';
  row.dataset.id = stored.id;
  const item = document.createElement('button');
  item.type = 'button';
  item.className = stored.id === state.conversation?.id ? 'history-item current' : 'history-item';

  const title = document.createElement('span');
  title.className = 'history-title';
  title.textContent = stored.title || t('history.untitled');

  const host = stored.url ? new URL(stored.url).hostname.replace(/^www\./, '') : '';
  const meta = document.createElement('span');
  meta.className = 'history-meta';
  meta.textContent = [stored.preset, host, formatRelativeTime(stored.updatedAt)].filter(Boolean).join(' · ');

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'history-delete';
  remove.dataset.tip = t('history.delete');
  remove.setAttribute('aria-label', t('history.deleteNamed', { title: title.textContent }));
  remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  remove.addEventListener('click', async () => {
    await removeConversation(stored.id);
    if (stored.id === state.conversation?.id) {
      clearQueue();
      resetThread();
    }
    const undoRow = buildUndoRow(stored);
    row.replaceWith(undoRow);
    undoRow.querySelector('button').focus();
  });

  item.append(title, meta);
  item.addEventListener('click', async () => {
    const fresh = (await listConversations()).find((candidate) => candidate.id === stored.id);
    if (!fresh) {
      await renderHistory();

      return;
    }
    await openConversation(fresh);
    chatBack.hidden = false;
  });
  row.append(item, remove);

  return row;
}

/**
 * Build the row that stands in for a deleted conversation for a few seconds and offers to bring it back.
 * @param {import('./history-store.js').Conversation} stored
 * @returns {HTMLElement}
 */
function buildUndoRow (stored) {
  const row = document.createElement('div');
  row.className = 'history-undo';
  row.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.className = 'history-undo-text';
  const undo = document.createElement('button');
  undo.type = 'button';
  undo.className = 'history-undo-button';
  undo.textContent = t('history.undo');
  row.append(text, undo);
  // A live region announces text that changes after it is in the page, not text it was born with.
  setTimeout(() => { text.textContent = t('history.deleted', { title: stored.title || t('history.untitled') }); }, 50);

  const expire = setTimeout(() => {
    const hadFocus = row.contains(document.activeElement);
    const heading = row.previousElementSibling;
    row.remove();
    const next = heading?.nextElementSibling;
    if (heading?.classList.contains('history-group') && (!next || next.classList.contains('history-group'))) {
      heading.remove();
    }
    if (!historyList.querySelector('.history-row, .history-undo')) {
      renderHistory();
    }
    if (hadFocus) {
      historySearch.focus();
    }
  }, UNDO_DELETE_MS);
  undo.addEventListener('click', async () => {
    clearTimeout(expire);
    await restoreConversation(stored);
    await renderHistory();
    historyList.querySelector(`.history-row[data-id="${CSS.escape(stored.id)}"] .history-item`)?.focus();
  });

  return row;
}

/**
 * Render the history list, filtered by the search box.
 * @returns {Promise<void>}
 */
export async function renderHistory () {
  const query = historySearch.value.trim().toLowerCase();
  const conversations = (await listConversations()).filter((stored) => !query
    || stored.title.toLowerCase().includes(query)
    || stored.url.toLowerCase().includes(query)
    || stored.messages.some((message) => message.text.toLowerCase().includes(query)));

  if (conversations.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = t(query ? 'history.noMatch' : 'history.empty');
    historyList.replaceChildren(empty);

    return;
  }

  const fragment = document.createDocumentFragment();
  let currentGroup = '';
  for (const stored of conversations) {
    const group = dayGroup(stored.updatedAt);
    if (group !== currentGroup) {
      currentGroup = group;
      const heading = document.createElement('div');
      heading.className = 'history-group';
      heading.textContent = group;
      fragment.append(heading);
    }
    fragment.append(buildHistoryItem(stored));
  }
  historyList.replaceChildren(fragment);
}

/**
 * Switch between the chat, the history list and the settings, opening settings at a pane when one is named.
 * @param {'chat' | 'history' | 'settings'} view
 * @param {string} [pane]
 * @param {HTMLElement | null} [focusTarget] what takes focus on the chat view instead of the composer
 */
export function showView (view, pane = '', focusTarget = null) {
  historyView.hidden = view !== 'history';
  settingsView.hidden = view !== 'settings';
  chatView.hidden = view !== 'chat';
  historyToggle.setAttribute('aria-pressed', String(view === 'history'));
  optionsButton.setAttribute('aria-pressed', String(view === 'settings'));
  if (view === 'history') {
    chatBack.hidden = true;
    renderHistory();
    historySearch.focus();
  } else if (view === 'settings') {
    openSettingsFrame(pane);
  } else {
    state.onboarding.refresh();
    if (focusTarget) {
      focusTarget.focus();
    } else if (isOnboardingLocked()) {
      onboardRoot.querySelector('input, button, a')?.focus({ preventScroll: true });
    } else {
      state.promptInput.focus();
    }
  }
}

/**
 * Load the settings page into the sidebar once, keeping unsaved edits while the user goes back and forth.
 * @param {string} pane
 */
function openSettingsFrame (pane) {
  if (!settingsFrame.getAttribute('src')) {
    settingsFrame.src = chrome.runtime.getURL(`options.html?embedded=1${pane ? `#${pane}` : ''}`);
  } else if (pane) {
    settingsFrame.contentWindow.location.hash = pane;
  }
  settingsFrame.focus();
}
