import { buildChain, loadSettings, taskLabel } from './settings.js';
import { isNativeProvider } from './providers/catalog.js';
import { addReplyActions, appendMessage, buildStoredMessage, noteStopped, saveMessage } from './panel-messages.js';
import { appendToComposer, attachUserActions } from './panel-user-actions.js';
import { renderContext, showMessageContext } from './panel-composer.js';
import { beginRequest, clearQueue, endRequest, followBottom, isOnboardingLocked, rememberConversation, setPageChip, syncOnboardingLock } from './panel-session.js';
import { contextText, imageBlocks, itemSummary, makeItem, withAttachmentText } from './context-items.js';
import { chatBack, chatView, contextItems, emptyHint, historySearch, historyToggle, historyView, itemsOfMessage, jumpButton, loadMarkdown, mayTakeFocus, onboardRoot, optionsButton, replyRecords, settingsFrame, settingsView, thread } from './panel-dom.js';
import { describeActiveTab, wrapPageContent } from './prompts.js';
import { readActiveTab, runTurn } from './panel-turn.js';
import { t } from './i18n.js';
import { gatherMaterial } from './page-context.js';
import { hostOf } from './permissions.js';
import { createConversation, trackConversation } from './history-store.js';
import { clearHistorySearch, renderHistory } from './panel-history-list.js';
import { acquireConversation, applyReadOnly, leaveConversation } from './panel-claim.js';
import { refreshPageTab } from './panel-bar.js';
import { renderUsage } from './panel-usage.js';
import { youTubeVideoId } from './timestamps.js';
import { state } from './panel-state.js';

/**
 * Tell whether the first provider for chat is a CLI that can resume this conversation, so page text need not be re-sent.
 * @returns {Promise<boolean>}
 */
export async function primaryKeepsSession () {
  const [primary] = buildChain(await loadSettings(), 'chat', state.modelOverride);

  return Boolean(primary && isNativeProvider(primary.provider)) && Object.values(state.conversation?.sessions ?? {}).some(Boolean);
}

/**
 * Make a function that reads the page once, when a provider without the CLI's session turns out to need its text.
 * @param {{ title: string, url: string }} tab the page the question is about
 * @param {(pageText: string) => string | Array<object>} ask
 * @param {AbortSignal} signal
 * @returns {() => Promise<string | Array<object> | null>} null when that page can no longer be read
 */
function pageReader (tab, ask, signal) {
  const read = async () => {
    const material = state.pageExcluded ? null : await gatherMaterial('page', signal).catch(() => null);
    signal.throwIfAborted();

    return material?.url === tab.url ? ask(`${describeActiveTab({ title: material.title, url: material.url })}\n${wrapPageContent(material)}`) : null;
  };
  let reading = null;

  return () => (reading ??= read());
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
        noteStopped(controller.signal);
      }

      return;
    }
    const extra = { context: items.map(itemSummary), contextText: contextText(items) };
    const recordQuestion = async () => {
      try {
        return await saveMessage('user', question, extra, conversation);
      } catch {
        if (state.conversation?.id === conversation.id) {
          questionElement.remove();
          appendToComposer(question);
          contextItems.push(...items.filter((item) => !contextItems.includes(item)));
          renderContext();
          appendMessage('error', t('history.sendNotSaved'));
        }

        return { message: null, keptOnScreen: true };
      }
    };
    const withItems = (text) => {
      const images = imageBlocks(items);

      return images.length ? [...images, { type: 'text', text }] : text;
    };

    if (hasSession && conversation?.messages.some((message) => message.role === 'assistant')) {
      const { message: recorded, keptOnScreen } = await recordQuestion();
      if (!recorded || controller.signal.aborted) {
        if (!recorded && !keptOnScreen && !state.readOnly && questionElement.isConnected) {
          resetThread();
        } else if (recorded && questionElement.isConnected) {
          noteStopped(controller.signal);
        }

        return;
      }
      itemsOfMessage.set(recorded, items);
      if (questionElement.isConnected) {
        attachUserActions(questionElement, recorded);
      }
      const tab = state.pageExcluded ? null : await readActiveTab();
      if (controller.signal.aborted) {
        if (questionElement.isConnected) {
          noteStopped(controller.signal);
        }

        return;
      }
      const ask = (pageText) => withItems([pageText, extra.contextText, question].filter(Boolean).join('\n\n'));
      await runTurn(ask(describeActiveTab(tab)), { profile: 'chat', useBrowserTools: true, readPage: tab ? pageReader(tab, ask, controller.signal) : undefined });

      return;
    }

    let content = [extra.contextText, question].filter(Boolean).join('\n\n');
    let origin = { title: question.slice(0, 80), url: '', preset: taskLabel('chat') };
    const active = () => !controller.signal.aborted && state.conversation === conversation;
    if (state.pageExcluded) {
      appendMessage('meta', t('chat.pageExcluded'));
    } else {
      try {
        const material = await gatherMaterial('page', controller.signal);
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
        noteStopped(controller.signal);
      }

      return;
    }
    if (!conversation) {
      conversation = createConversation(origin);
      state.conversation = conversation;
      rememberConversation(conversation.id);
      await acquireConversation(conversation, { created: true });
    }
    const { message: recorded, keptOnScreen } = await recordQuestion();
    if (!recorded || controller.signal.aborted) {
      if (!recorded && !keptOnScreen && !state.readOnly && questionElement.isConnected) {
        resetThread();
      } else if (recorded && questionElement.isConnected) {
        noteStopped(controller.signal);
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
  state.threadResets = (state.threadResets ?? 0) + 1;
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
  renderUsage();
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
 * Build every message of a conversation off the page, so a long chat costs one layout and no rescans of the thread.
 * @param {DocumentFragment} messages keeps what was built before a reply that fails to render
 * @param {import('./history-store.js').Conversation} conversation
 * @param {typeof import('./markdown.js').markdownToFragment} markdownToFragment
 */
function fillStoredMessages (messages, conversation, markdownToFragment) {
  const timestamps = Boolean(youTubeVideoId(conversation.url ?? ''));
  const lastAssistant = conversation.messages.findLast((message) => message.role === 'assistant');
  for (const message of conversation.messages) {
    const element = buildStoredMessage(message.role, message.role === 'assistant' ? '' : message.text, markdownToFragment);
    messages.append(element);
    if (message.role === 'user') {
      const restored = itemsOfMessage.get(message) ?? withAttachmentText(message.context ?? [], message.contextText).map(makeItem);
      if (restored.length) {
        itemsOfMessage.set(message, restored);
      }
      showMessageContext(element, restored);
      attachUserActions(element, message);
    } else if (message.role === 'assistant') {
      const body = document.createElement('div');
      body.append(markdownToFragment(message.text, { timestamps }));
      element.append(body);
      replyRecords.set(element, message);
      addReplyActions(element, message.text, {
        providerLabel: message.provider,
        suggestions: message === lastAssistant ? message.suggestions : [],
        usage: message.usage ?? null,
      });
    }
  }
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
  if (conversation.messages.length > 0) {
    syncOnboardingLock();
  }
  const messages = document.createDocumentFragment();
  try {
    fillStoredMessages(messages, conversation, markdownToFragment);
  } finally {
    thread.append(messages);
    applyReadOnly();
  }
  for (const reply of thread.querySelectorAll('.message.assistant')) {
    renderDiagrams(reply).catch(() => {});
  }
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
 * Show a stored conversation in the chat view so it can be continued, unless the user started another one meanwhile.
 * @param {import('./history-store.js').Conversation} stored
 * @param {{ keepsView?: boolean }} [options] keepsView leaves the history list or the settings open
 * @returns {Promise<boolean>} whether the panel still holds this conversation
 */
export async function openConversation (stored, { keepsView = false } = {}) {
  clearQueue();
  resetThread();
  rememberConversation(stored.id);
  const rendered = adoptStored(stored);
  await acquireConversation(stored);
  await rendered;
  if (state.conversation?.id !== stored.id) {
    return false;
  }
  if (!keepsView || !chatView.hidden) {
    showView('chat');
  }
  state.stickToBottom = true;
  followBottom();

  return true;
}

/**
 * Switch between the chat, the history list and the settings, opening settings at a pane when one is named.
 * @param {'chat' | 'history' | 'settings'} view
 * @param {string} [pane]
 * @param {HTMLElement | null} [focusTarget] what takes focus on the chat view instead of the composer
 */
export function showView (view, pane = '', focusTarget = null) {
  historyView.hidden = view !== 'history';
  if (historyView.hidden) {
    clearHistorySearch();
  }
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
    if (!mayTakeFocus()) {
      return;
    }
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
