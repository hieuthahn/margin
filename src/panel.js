import { buildDesignMdCard, extractDesignMd, withoutDownloadAsks } from './design-md.js';
import { createConversation, listConversations, removeConversation, saveConversation } from './history-store.js';
import { describeError, isMissingHost, streamReply, syncCliModels } from './llm.js';
import { contextText, imageBlocks, itemSummary, makeItem, readFileItem, selectionItem, withAttachmentText } from './context-items.js';
import { buildChip, buildMessageContext, installAttachmentPreview } from './attachments.js';
import { gatherMaterial, getActiveTab, readTabMaterial } from './page-context.js';
import { createComposer } from './composer-editor.js';
import { suggestedSkill } from './page-suggestions.js';
import { tablesToTsv } from './table-export.js';
import { buildSystemPrompt, describeActiveTab, ROLES, withLanguage, wrapPageContent } from './prompts.js';
import { isNativeProvider, modelEfforts, resolveEffort } from './providers.js';
import { BUILTIN_MODEL, isBuiltinProvider } from './builtin-ai.js';
import { mountOnboarding, needsOnboarding } from './onboarding.js';
import { isMac, openShortcutSettings, readShortcut, suggestedShortcut } from './shortcut.js';
import { installTooltips } from './tooltip.js';
import { hostBrowserTools, loadBrowserTools, saveBrowserTools } from './browser-tools.js';
import { loadWebhookHeaders, loadWebhookTools, saveWebhookTools } from './webhook-tools.js';
import { loadMcpHeaders, loadMcpServers, saveMcpServers } from './mcp-tools.js';
import { openPageTools } from './webmcp.js';
import { createDropdown } from './dropdown.js';
import { buildChain, EFFORT_OPTIONS, cliModelName, effortOptions, loadCliModels, loadModelOverride, loadProviderKeys, loadSettings, providerLabel, rememberModelVersion, saveModelOverride, saveSettings, taskLabel } from './settings.js';
import { loadSkills, matchSlash, skillLabel } from './skills.js';
import { applyI18n, currentLocale, initI18n, t } from './i18n.js';
import { seekVideo, youTubeVideoId } from './timestamps.js';
import { hasAllSites, hostOf, requestNative, requestOrigin, setAllSites } from './permissions.js';

const loadMarkdown = () => import('./markdown.js');
import { recommendedTool, RECOMMENDED_TOOLS, TOOL_NEEDS } from './tool-recommendations.js';
const STICKY_THRESHOLD_PX = 48;
const MARKDOWN_HINT = /[*_`~#>|[]|^\s*(?:[-+]|\d+\.)\s/m;
await initI18n();
applyI18n();

const panelParams = new URLSearchParams(location.search);
const embedded = panelParams.has('embedded');
const resumeKeyPromise = Promise.resolve(embedded && panelParams.get('tab') ? `overlayConversation:${panelParams.get('tab')}` : null);

const chatView = document.getElementById('chat-view');
const historyView = document.getElementById('history-view');
const historyToggle = document.getElementById('toggle-history');
const historyList = document.getElementById('history-list');
const historySearch = document.getElementById('history-search');
const thread = document.getElementById('thread');
const emptyHint = document.getElementById('empty');
const toolTips = document.getElementById('tool-tips');
const tipsPill = document.getElementById('tips-pill');
const TIPS_COLLAPSE_MS = 320;
const TIPS_EXPAND_MS = 280;
const EASE_DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)';
let expandTipsNext = false;
const onboardRoot = document.getElementById('onboard');
const shortcutNotice = document.getElementById('shortcut-notice');
const roleAsk = document.getElementById('role-ask');
let tipNeed = TOOL_NEEDS[0].id;
const jumpButton = document.getElementById('jump');
const pageChip = document.getElementById('page-chip');
const pageChipLabel = document.getElementById('page-chip-label');
const composer = document.getElementById('composer');
const chatBack = document.getElementById('chat-back');
const promptInput = createComposer(document.getElementById('prompt-host'), {
  placeholder: t('composer.placeholder'),
  attributes: { id: 'prompt', role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': 'slash-menu', 'aria-label': t('composer.placeholder') },
  onSubmit: () => composer.requestSubmit(),
  onKeyDown: (event) => handleMenuKey(event),
  onPaste: (event) => pasteFiles(event),
  onInput: () => {
    updateSendState();
    updateMenu();
  },
  onFocus: () => updateMenu(),
  onBlur: () => closeMenu(),
});
promptInput.element.setAttribute('aria-expanded', 'false');
const sendButton = document.getElementById('send');
const presetNav = document.getElementById('presets');
const slashMenu = document.getElementById('slash-menu');
const queueList = document.getElementById('queue');
const contextList = document.getElementById('context-chips');
const PAGE_CHIP_ID = 'active-page';
const fileInput = document.getElementById('attach-input');
const micButton = document.getElementById('mic');
const toolsChip = document.getElementById('tools-chip');
const toolsPop = document.getElementById('tools-pop');
const usageLabel = document.getElementById('usage');
const moreChip = document.getElementById('more-chip');
const modelPicker = createDropdown({ options: [], value: 'auto', label: t('bar.model'), id: 'model-picker', emptyText: t('bar.noModel') });
const effortPicker = createDropdown({ options: effortOptions(EFFORT_OPTIONS), value: 'low', label: t('bar.effort'), id: 'effort-picker' });
document.getElementById('model-slot').append(modelPicker);
document.getElementById('effort-slot').append(effortPicker);
Object.assign(effortPicker.querySelector('.dd-trigger'), { title: t('bar.effortHint') }).dataset.tipText = '';

let conversation = null;
let activeRequest = null;
let pendingTurn = Promise.resolve();
const messageOfElement = new WeakMap();
const itemsOfMessage = new WeakMap();
let stickToBottom = true;
let skills = [];
let role = '';
const noticedTools = new Set();
const replyRecords = new WeakMap();
const queue = [];
let menu = null;
let modelOverride = null;
let recognition = null;
let pendingRetry = null;
let pageTab = null;
let pageExcluded = false;
let voiceErrorCard = null;
const errorRetries = new WeakMap();
const errorFixes = new WeakMap();
const contextItems = [];

/**
 * Register this panel with the service worker, reconnecting whenever the worker restarts.
 * @returns {Promise<void>}
 */
async function connectToBackground () {
  const { id: windowId } = await chrome.windows.getCurrent();
  const port = chrome.runtime.connect({ name: 'margin-panel' });
  port.postMessage({ type: 'panel-ready', windowId });
  port.onMessage.addListener((message) => {
    if (message?.type === 'close') {
      closePanel();
    }
  });
  port.onDisconnect.addListener(() => {
    connectToBackground();
  });
}

if (embedded) {
  window.addEventListener('blur', () => window.parent.postMessage({ type: 'margin:blur' }, '*'));
}

/**
 * Close the side panel at once, or ask the page to slide the in-page sidebar away.
 */
function closePanel () {
  if (embedded) {
    window.parent.postMessage({ type: 'margin:close' }, '*');

    return;
  }
  window.close();
}

/**
 * Remember which conversation this tab shows, so the in-page sidebar reopens it after navigation.
 * @param {string | null} conversationId
 * @returns {Promise<void>}
 */
async function rememberConversation (conversationId) {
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
 * Reopen the conversation this tab showed before it navigated.
 * @returns {Promise<void>}
 */
async function resumeConversation () {
  const resumeKey = await resumeKeyPromise;
  if (!resumeKey) {
    return;
  }
  const { [resumeKey]: conversationId } = await chrome.storage.session.get(resumeKey);
  const stored = conversationId && (await listConversations()).find((candidate) => candidate.id === conversationId);
  if (stored && !conversation) {
    await openConversation(stored);
  }
}

/**
 * Enable the send button only when there is text to send or a reply to stop.
 */
function updateSendState () {
  const hasDraft = !promptInput.isEmpty || contextItems.some((item) => !item.loading && !item.error);
  document.body.classList.toggle('has-draft', hasDraft);
  sendButton.disabled = !activeRequest && !hasDraft;
  sendButton.setAttribute('aria-label', t(!activeRequest ? 'composer.send' : hasDraft ? 'composer.queue' : 'composer.stop'));
}

/**
 * Show the messages waiting for the current reply to finish; clicking one puts it back in the composer.
 */
function renderQueue () {
  queueList.replaceChildren(...queue.map(({ text, items }, index) => {
    const row = document.createElement('div');
    row.className = 'queued';
    row.dataset.index = String(index);
    row.innerHTML = '<span class="queued-label"></span><span class="queued-text"></span><button type="button" class="queued-edit"></button><button type="button" class="queued-remove"></button>';
    row.querySelector('.queued-label').textContent = t('queue.label', { n: index + 1 });
    row.querySelector('.queued-text').textContent = items.length ? `${text} · ${t('queue.withContext', { n: items.length })}` : text;
    row.querySelector('.queued-edit').textContent = t('queue.edit');
    row.querySelector('.queued-remove').textContent = '×';
    row.querySelector('.queued-remove').setAttribute('aria-label', t('queue.remove'));

    return row;
  }));
  queueList.hidden = queue.length === 0;
}

/**
 * Stop the reply in flight and drop everything waiting behind it.
 */
function stopAll () {
  queue.length = 0;
  renderQueue();
  activeRequest?.abort();
}

/**
 * Send a message now, or queue it while a reply is running, then work through the queue in order.
 * @param {string} text
 * @returns {Promise<void>}
 */
async function submitText (text, items = []) {
  if (activeRequest) {
    queue.push({ text, items });
    renderQueue();

    return;
  }
  let next = { text, items };
  while (next) {
    const called = matchSlash(next.text, skills);
    await (called ? runSkill(called.skill, called.note, next.items) : sendFollowUp(next.text, next.items));
    next = queue.shift();
    renderQueue();
  }
}

/**
 * Mark the panel busy before page reading starts, so stop works during it too.
 * @returns {AbortController}
 */
function beginRequest () {
  activeRequest = new AbortController();
  setBusy(true);

  return activeRequest;
}

/**
 * Clear the busy state of a request that ended before a reply started.
 * @param {AbortController} controller
 */
function endRequest (controller) {
  if (activeRequest === controller) {
    activeRequest = null;
    setBusy(false);
  }
}

/**
 * Scroll the thread to the bottom when the user has not scrolled away.
 */
function followBottom () {
  if (stickToBottom) {
    thread.scrollTop = thread.scrollHeight;
  }
}

/**
 * Show the page a conversation is about in the toolbar.
 * @param {string} title
 * @param {string} url
 */
function setPageChip (title, url) {
  const label = title || t('app.noPage');
  if (pageChipLabel.textContent !== label) {
    pageChipLabel.classList.remove('changed');
    void pageChipLabel.offsetWidth;
    pageChipLabel.classList.add('changed');
  }
  pageChipLabel.textContent = label;
  pageChip.title = url ?? '';
}

/**
 * Show an error with a retry button and, when there is more to say, a details toggle.
 * The same error again, right after itself or after its retry, bumps a counter and shakes the card instead of stacking.
 * @param {string} text
 * @param {{ retry: (card: HTMLElement) => unknown, detail?: string, action?: { label: string, run: () => unknown } }} options action adds a button for the fix, such as granting a permission
 * @returns {HTMLElement}
 */
function showError (text, { retry, detail = '', action }) {
  const last = thread.lastElementChild;
  const repeatOf = last?.classList.contains('error') && last.dataset.text === text ? last : null;
  const card = repeatOf ?? buildErrorCard(text);
  const carried = repeatOf ? Number(card.dataset.count) : pendingRetry?.text === text ? pendingRetry.count : 0;
  errorRetries.set(card, retry);
  setErrorDetail(card, detail);
  setErrorAction(card, action);
  if (!repeatOf) {
    thread.append(card);
  }
  if (carried) {
    card.dataset.count = String(carried + 1);
    const badge = card.querySelector('.error-count');
    badge.textContent = `×${carried + 1}`;
    badge.hidden = false;
    card.classList.remove('is-repeat');
    void card.offsetWidth;
    card.classList.add('is-repeat');
  }
  pendingRetry = null;
  emptyHint.hidden = true;
  followBottom();

  return card;
}

/**
 * Build an empty error card with its retry and details buttons wired.
 * @param {string} text
 * @returns {HTMLElement}
 */
function buildErrorCard (text) {
  const card = document.createElement('div');
  card.className = 'message error enter';
  card.setAttribute('role', 'alert');
  Object.assign(card.dataset, { text, count: '1' });
  card.innerHTML = '<p class="error-line"><span class="error-text"></span><span class="error-count" hidden></span></p><p class="error-detail" hidden></p><div class="error-actions"><button type="button" class="error-action error-retry"></button><button type="button" class="error-action error-more" aria-expanded="false" hidden></button></div>';
  card.querySelector('.error-text').textContent = text;
  const retryButton = card.querySelector('.error-retry');
  retryButton.textContent = t('error.retry');
  retryButton.addEventListener('click', async () => {
    const run = errorRetries.get(card);
    if (!run || card.classList.contains('is-retrying')) {
      return;
    }
    card.classList.add('is-retrying');
    retryButton.disabled = true;
    retryButton.textContent = t('error.retrying');
    pendingRetry = { text, count: Number(card.dataset.count) };
    try {
      await run(card);
    } finally {
      if (pendingRetry?.text === text) {
        pendingRetry = null;
      }
      card.classList.remove('is-retrying');
      retryButton.disabled = false;
      retryButton.textContent = t('error.retry');
    }
  });
  const moreButton = card.querySelector('.error-more');
  moreButton.addEventListener('click', () => {
    const open = moreButton.getAttribute('aria-expanded') !== 'true';
    moreButton.setAttribute('aria-expanded', String(open));
    moreButton.textContent = t(open ? 'error.hideDetails' : 'error.details');
    card.querySelector('.error-detail').hidden = !open;
  });

  return card;
}

/**
 * Put the extra explanation on an error card and show its toggle only when there is one.
 * @param {HTMLElement} card
 * @param {string} detail
 */
function setErrorDetail (card, detail) {
  const text = detail.trim() === card.dataset.text ? '' : detail.trim();
  const moreButton = card.querySelector('.error-more');
  card.querySelector('.error-detail').textContent = text;
  moreButton.hidden = !text;
  if (moreButton.getAttribute('aria-expanded') !== 'true') {
    moreButton.textContent = t('error.details');
  }
  if (!text) {
    card.querySelector('.error-detail').hidden = true;
    moreButton.setAttribute('aria-expanded', 'false');
  }
}

/**
 * Show the card's fix button for this error, or hide it when there is none.
 * @param {HTMLElement} card
 * @param {{ label: string, run: () => unknown } | undefined} action
 */
function setErrorAction (card, action) {
  let button = card.querySelector('.error-fix');
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'error-action error-fix';
    button.addEventListener('click', () => errorFixes.get(card)?.(card));
    card.querySelector('.error-actions').prepend(button);
  }
  button.hidden = !action;
  button.textContent = action?.label ?? '';
  errorFixes.set(card, action?.run);
}

/**
 * Offer to let Margin reach the site an error was blocked on, then retry the card.
 * @param {unknown} error
 * @returns {{ label: string, run: (card: HTMLElement) => Promise<void> } | undefined}
 */
function siteAccessAction (error) {
  if (!error?.siteAccess) {
    return undefined;
  }

  return {
    label: t('permission.allowSite', { host: hostOf(error.siteAccess) }),
    run: async (card) => {
      if (await requestOrigin(error.siteAccess).catch(() => false)) {
        card.querySelector('.error-retry')?.click();
      }
    },
  };
}

/**
 * Offer the permission an error needs: a blocked site, or native messaging for Codex and Claude.
 * @param {unknown} error
 * @returns {{ label: string, run: (card: HTMLElement) => Promise<void> } | undefined}
 */
function permissionAction (error) {
  if (error?.allSites) {
    return {
      label: t('permission.allowAllSites'),
      run: async (card) => {
        if (await setAllSites(true).catch(() => false)) {
          card.querySelector('.error-retry')?.click();
        }
      },
    };
  }
  if (!error?.nativeAccess) {
    return siteAccessAction(error);
  }

  return {
    label: t('permission.allowNative'),
    run: async (card) => {
      if (await requestNative().catch(() => false)) {
        card.querySelector('.error-retry')?.click();
      }
    },
  };
}

/**
 * Describe an error for the details toggle: its type and raw message.
 * @param {unknown} error
 * @returns {string}
 */
function errorDetail (error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/**
 * Append a message element to the thread and return it.
 * @param {'user' | 'assistant' | 'meta' | 'error'} role
 * @param {string} text
 * @param {{ animate?: boolean }} options
 * @returns {HTMLElement}
 */
function appendMessage (role, text = '', { animate = true } = {}) {
  emptyHint.hidden = true;
  const element = document.createElement('div');
  element.className = animate ? `message ${role} enter` : `message ${role}`;
  element.textContent = text;
  thread.append(element);
  if (role === 'user' && MARKDOWN_HINT.test(text)) {
    renderUserMarkdown(element, text);
  }
  followBottom();

  return element;
}

/**
 * Swap a sent message's plain text for rendered Markdown, keeping single line breaks the way they were typed.
 * @param {HTMLElement} element
 * @param {string} text
 * @returns {Promise<void>}
 */
async function renderUserMarkdown (element, text) {
  const { markdownToFragment } = await loadMarkdown();
  const plain = element.firstChild;
  if (plain?.nodeType !== Node.TEXT_NODE || plain.textContent !== text) {
    return;
  }
  const body = document.createElement('div');
  body.className = 'user-text';
  body.append(markdownToFragment(text, { breaks: true }));
  plain.replaceWith(body);
  element.classList.add('is-markdown');
}

/**
 * Append a status line with a spinner and return it.
 * @param {string} text
 * @returns {HTMLElement}
 */
function appendStatus (text) {
  const element = appendMessage('meta');
  const spinner = document.createElement('span');
  spinner.className = 'spinner';
  const label = document.createElement('span');
  label.textContent = text;
  element.append(spinner, label);

  return element;
}

const TAB_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M8 4v5"/></svg>';
const QUICK_ACTIONS = Object.freeze(['shorter', 'detailed', 'checklist']);
const REWIND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const TABLE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M3 15h18"/><path d="M10 4v16"/></svg>';
const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12"/><path d="m8 7 4-4 4 4"/><path d="M8 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2"/></svg>';
const EDIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.4 3.6a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
const TOOL_ICON = '<svg class="tools-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/></svg>';
const POINTER_ICON = '<svg class="tools-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m4 4 7 17 2.5-7.5L21 11z"/></svg>';
const SETTINGS_ICON = '<svg class="tools-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10"/><path d="M18 6h2"/><circle cx="16" cy="6" r="2"/><path d="M4 12h2"/><path d="M10 12h10"/><circle cx="8" cy="12" r="2"/><path d="M4 18h10"/><path d="M18 18h2"/><circle cx="16" cy="18" r="2"/></svg>';
const MAX_FAVICON_DATA = 8000;
const GLOBE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const SPARKLE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.9 4.6 2.6 7.1 9.5 9.5-6.9 2.4-8.6 4.9-9.5 9.5-.9-4.6-2.6-7.1-9.5-9.5 6.9-2.4 8.6-4.9 9.5-9.5Z"/></svg>';

/**
 * Build one small action button for the reply toolbar.
 * @param {string} className
 * @param {string} html
 * @param {Record<string, string>} data
 * @returns {HTMLButtonElement}
 */
function buildActionButton (className, html, data = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.innerHTML = html;
  Object.assign(button.dataset, data);

  return button;
}

/**
 * Open the system share sheet for a reply, or save it as a Markdown file where sharing is unavailable.
 * @param {HTMLButtonElement} button
 * @param {string} markdown
 * @returns {Promise<void>}
 */
async function shareReply (button, markdown) {
  const title = conversation?.title || 'Margin';
  // macOS lists a separate title as a second shared item, so the text goes alone.
  const payload = { text: markdown };
  if (navigator.canShare?.(payload)) {
    try {
      await navigator.share(payload);

      return;
    } catch (error) {
      if (error.name === 'AbortError') {
        return;
      }
    }
  }
  saveMarkdown(title, markdown);
  button.innerHTML = CHECK_ICON;
  button.title = t('action.saved');
  setTimeout(() => {
    button.innerHTML = SHARE_ICON;
    button.title = t('action.share');
  }, 1500);
}

/**
 * Download text as a Markdown file named after the conversation.
 * @param {string} title
 * @param {string} markdown
 */
function saveMarkdown (title, markdown) {
  const name = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'margin';
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Build the button that copies a reply's tables as tab-separated rows, which paste into a spreadsheet as cells.
 * @param {() => string} replyText
 * @returns {HTMLButtonElement}
 */
function buildTableCopyButton (replyText) {
  const button = buildActionButton('reply-action reply-icon reply-table', TABLE_ICON);
  button.title = t('action.copyTable');
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(tablesToTsv(replyText()));
    button.innerHTML = CHECK_ICON;
    button.title = t('action.copiedTable');
    setTimeout(() => {
      button.innerHTML = TABLE_ICON;
      button.title = t('action.copyTable');
    }, 1500);
  });

  return button;
}

/**
 * Render a finished assistant reply with its toolbar and, for the latest reply, follow-up suggestions.
 * @param {HTMLElement} element
 * @param {string} markdown
 * @param {{ providerLabel?: string, suggestions?: Array<string>, usage?: { input: number, output: number } | null, costNote?: string }} options
 */
function addReplyActions (element, markdown, { providerLabel = '', suggestions = [], usage = null, costNote = '' } = {}) {
  const actions = document.createElement('div');
  actions.className = 'reply-actions';
  const copyButton = buildActionButton('reply-action reply-icon reply-copy', COPY_ICON);
  copyButton.title = t('action.copy');
  const replyText = () => replyRecords.get(element)?.text ?? markdown;
  copyButton.addEventListener('click', async () => {
    await navigator.clipboard.writeText(replyText());
    copyButton.innerHTML = CHECK_ICON;
    copyButton.title = t('action.copied');
    setTimeout(() => {
      copyButton.innerHTML = COPY_ICON;
      copyButton.title = t('action.copy');
    }, 1500);
  });
  const shareButton = buildActionButton('reply-action reply-icon reply-share', SHARE_ICON);
  shareButton.title = t('action.share');
  shareButton.addEventListener('click', () => shareReply(shareButton, replyText()));
  const tableButtons = tablesToTsv(markdown) ? [buildTableCopyButton(replyText)] : [];
  actions.append(copyButton, ...tableButtons, shareButton, ...QUICK_ACTIONS.map((action) => buildActionButton('reply-action quick-action', t(`action.${action}`), { prompt: t(`action.${action}Prompt`) })));
  if (providerLabel) {
    const badge = document.createElement('span');
    badge.className = 'reply-provider';
    badge.textContent = usage ? `${providerLabel} · ↑${compactCount(usage.input)} ↓${compactCount(usage.output)}` : providerLabel;
    if (usage) {
      badge.title = [t('reply.usage', { input: usage.input.toLocaleString(currentLocale()), output: usage.output.toLocaleString(currentLocale()) }), costNote].filter(Boolean).join('\n');
      badge.dataset.tipText = '';
    }
    actions.append(badge);
  }
  for (const box of element.querySelectorAll('.task-check')) {
    box.disabled = false;
  }
  const designMd = extractDesignMd(markdown);
  if (designMd) {
    element.append(buildDesignMdCard(designMd));
  }
  element.append(actions);
  const shownSuggestions = designMd ? withoutDownloadAsks(suggestions) : suggestions;

  if (shownSuggestions.length > 0) {
    const list = document.createElement('div');
    list.className = 'suggestions';
    list.append(...shownSuggestions.map((text, index) => {
      const chip = buildActionButton('suggestion', `${SPARKLE_ICON}<span></span>`, { prompt: text });
      chip.querySelector('span').textContent = text;
      chip.style.setProperty('--index', String(index));

      return chip;
    }));
    element.append(list);
  }
}

/**
 * Let the user rewind to a typed message: edit it and send it again.
 * @param {HTMLElement} element
 * @param {{ role: string, text: string, preset?: string }} message
 */
function attachUserActions (element, message) {
  messageOfElement.set(element, message);
  const bar = document.createElement('div');
  bar.className = 'user-actions';
  const buttons = [
    ...(message.preset ? [] : [['retry', REWIND_ICON, t('action.resend')], ['edit', EDIT_ICON, t('action.rewind')]]),
    ['copy', COPY_ICON, t('action.copy')],
    ['stop', STOP_ICON, t('composer.stop')],
  ];
  for (const [action, icon, label] of buttons) {
    const button = buildActionButton(`user-action user-${action}`, icon, { userAction: action });
    button.title = label;
    button.setAttribute('aria-label', label);
    bar.append(button);
  }
  element.append(bar);
}

/**
 * Run a button from a sent message's toolbar: resend, edit, copy or stop its reply.
 * @param {HTMLButtonElement} button
 * @returns {Promise<void>}
 */
async function runUserAction (button) {
  const element = button.closest('.message');
  const message = messageOfElement.get(element);
  const action = button.dataset.userAction;
  if (!message) {
    return;
  }
  if (action === 'stop') {
    stopAll();
  } else if (action === 'copy') {
    await navigator.clipboard.writeText(message.text);
    button.innerHTML = CHECK_ICON;
    button.title = t('action.copied');
    setTimeout(() => {
      button.innerHTML = COPY_ICON;
      button.title = t('action.copy');
    }, 1200);
  } else if (action === 'edit') {
    editInPlace(element, message);
  } else if (action === 'retry' && await rewindTo(element)) {
    submitText(message.text, itemsOfMessage.get(message) ?? []);
  }
}

/**
 * Turn a sent message into an editor where it sits; sending drops it and what follows, then asks again with the new text.
 * @param {HTMLElement} element
 * @param {{ text: string }} message
 */
function editInPlace (element, message) {
  thread.querySelector('.message.user.editing .inline-cancel')?.click();
  const saved = [...element.childNodes];
  const editor = document.createElement('div');
  editor.className = 'inline-edit';
  const host = document.createElement('div');
  host.className = 'inline-host';
  const actions = document.createElement('div');
  actions.className = 'inline-actions';
  const cancel = buildActionButton('inline-cancel', '');
  cancel.textContent = t('edit.cancel');
  const send = buildActionButton('inline-send', '');
  send.textContent = t('edit.send');
  actions.append(cancel, send);
  editor.append(host, actions);
  element.classList.add('editing');
  element.replaceChildren(editor, ...saved.filter((node) => node.classList?.contains('message-context')));
  let input = null;
  const close = () => {
    input.destroy();
    element.classList.remove('editing');
    element.replaceChildren(...saved);
  };
  const submit = async () => {
    const text = input.value.trim();
    if (!text) {
      return;
    }
    if (await rewindTo(element)) {
      input.destroy();
      submitText(text, itemsOfMessage.get(message) ?? []);
    }
  };
  input = createComposer(host, {
    placeholder: '',
    attributes: { class: 'inline-input', 'aria-label': t('action.rewind') },
    onSubmit: submit,
    onKeyDown: (event) => {
      if (event.key !== 'Escape') {
        return false;
      }
      close();

      return true;
    },
    onInput: () => {
      send.disabled = input.isEmpty;
    },
  });
  input.value = message.text;
  cancel.addEventListener('click', close);
  send.addEventListener('click', submit);
  input.focus();
}

/**
 * Drop a message and everything after it, stopping a reply in flight.
 * @param {HTMLElement} element
 * @returns {Promise<boolean>} whether the message was dropped
 */
async function rewindTo (element) {
  const message = messageOfElement.get(element);
  if (!message || !conversation) {
    return false;
  }
  if (activeRequest) {
    activeRequest.abort();
    await pendingTurn;
  }
  const index = conversation.messages.indexOf(message);
  if (index === -1) {
    return false;
  }

  conversation.messages = conversation.messages.slice(0, index);
  conversation.sessions = {};
  while (element.nextSibling) {
    element.nextSibling.remove();
  }
  element.remove();
  if (conversation.messages.some((stored) => stored.role === 'assistant')) {
    conversation.updatedAt = Date.now();
    await saveConversation(conversation);
  } else {
    await removeConversation(conversation.id);
    resetThread();
  }

  return true;
}

/**
 * Toggle the busy state of every control.
 * @param {boolean} busy
 */
function setBusy (busy) {
  document.body.classList.toggle('busy', busy);
  document.getElementById('history-back').title = busy ? t('history.backBusy') : t('history.back');
  for (const element of thread.querySelectorAll('.message.user.is-pending')) {
    element.classList.remove('is-pending');
  }
  if (busy) {
    [...thread.querySelectorAll('.message.user')].at(-1)?.classList.add('is-pending');
  }
  for (const button of presetNav.querySelectorAll('.preset')) {
    button.disabled = busy;
  }
  updateSendState();
}

/**
 * Record a message on the current conversation and persist it.
 * @param {'user' | 'assistant' | 'meta'} role
 * @param {string} text
 * @param {{ provider?: string, suggestions?: Array<string> }} extra
 * @returns {Promise<{ role: string, text: string } | null>}
 */
async function recordMessage (role, text, extra = {}) {
  if (!conversation) {
    return null;
  }
  const message = { role, text, ...extra };
  conversation.messages.push(message);
  conversation.updatedAt = Date.now();
  await saveConversation(conversation);

  return message;
}

/**
 * Return the stored user and assistant turns, minus the turn being sent now.
 * @returns {Array<{ role: string, text: string }>}
 */
function priorTranscript () {
  const turns = (conversation?.messages ?? [])
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => (message.contextText ? { ...message, text: `${message.contextText}\n\n${message.text}` } : message));

  return turns.at(-1)?.role === 'user' ? turns.slice(0, -1) : turns;
}

/**
 * Shorten a provider failure reason for display.
 * @param {string} reason
 * @returns {string}
 */
function shortReason (reason) {
  if (/usage limit|rate limit|quota|429|exceeded|too many/i.test(reason)) {
    return t('reason.quota');
  }
  if (isMissingHost(reason)) {
    return t('reason.noHost');
  }
  if (/HTTP 40[13]|invalid api key|incorrect api key/i.test(reason)) {
    return t('reason.badKey');
  }
  if (/log ?in|auth|unauthori/i.test(reason)) {
    return t('reason.login');
  }

  return reason.split('\n')[0].slice(0, 80);
}

/**
 * Show the exact webhook request above a reply and wait for Allow or Deny; Stop counts as Deny.
 * @param {HTMLElement} replyElement
 * @param {{ tool: import('./webhook-tools.js').WebhookTool, request: import('./webhook-tools.js').WebhookRequest, signal: AbortSignal }} call
 * @returns {Promise<boolean>}
 */
function confirmToolCall (replyElement, { tool, request, signal }) {
  const card = document.createElement('div');
  card.className = 'message tool-call enter';
  card.setAttribute('role', 'alert');
  card.innerHTML = '<p class="tool-call-head"></p><pre class="tool-call-request"></pre><div class="tool-call-actions"><button type="button" class="tool-call-action is-primary" data-tool-answer="allow"></button><button type="button" class="tool-call-action" data-tool-answer="deny"></button></div>';
  card.querySelector('.tool-call-head').textContent = t('tool.confirm', { name: tool.name });
  const headerLines = Object.keys(request.headers).map((name) => `${name}: ${/^content-type$/i.test(name) ? request.headers[name] : '••••'}`);
  card.querySelector('.tool-call-request').textContent = [`${request.method} ${request.url}`, ...headerLines, ...(request.body ? ['', request.body] : [])].join('\n');
  card.querySelector('[data-tool-answer="allow"]').textContent = t('tool.allow');
  card.querySelector('[data-tool-answer="deny"]').textContent = t('tool.deny');
  replyElement.before(card);
  followBottom();

  return new Promise((resolve) => {
    const settle = (allowed) => {
      signal.removeEventListener('abort', onAbort);
      card.querySelector('.tool-call-actions').remove();
      card.classList.add(allowed ? 'is-allowed' : 'is-denied');
      card.querySelector('.tool-call-head').textContent = t(allowed ? 'tool.allowed' : 'tool.denied', { name: tool.name });
      resolve(allowed);
    };
    const onAbort = () => settle(false);
    signal.addEventListener('abort', onAbort, { once: true });
    card.querySelector('.tool-call-actions').addEventListener('click', (event) => {
      const answer = event.target.closest('[data-tool-answer]')?.dataset.toolAnswer;
      if (answer) {
        settle(answer === 'allow');
      }
    });
  });
}

/**
 * Send one user turn through the provider chain and stream the reply into the thread.
 * @param {string | Array<object>} content
 * @param {{ profile: string, useBrowserTools: boolean }} route
 * @returns {Promise<boolean>} false when the turn ended in an error or was stopped
 */
async function runTurn (content, { profile, useBrowserTools }) {
  let ok = true;
  let settleTurn;
  pendingTurn = new Promise((resolve) => {
    settleTurn = resolve;
  });
  const [settings, providerKeys, browserTools, webhookTools, webhookHeaders, mcpServers, mcpHeaders, { createStreamRenderer }] = await Promise.all([loadSettings(), loadProviderKeys(), loadBrowserTools(), loadWebhookTools(), loadWebhookHeaders(), loadMcpServers(), loadMcpHeaders(), loadMarkdown()]);
  const mcpNotices = new Set();
  for (const list of thread.querySelectorAll('.suggestions')) {
    list.remove();
  }
  const replyElement = appendMessage('assistant');
  const typing = document.createElement('div');
  typing.className = 'reply-pending';
  typing.innerHTML = '<span class="typing"><span></span><span></span><span></span></span><span class="activity"></span>';
  replyElement.append(typing);
  const activity = typing.querySelector('.activity');
  const body = document.createElement('div');
  let renderer = null;
  let turnUsage = null;
  let modelVersion = '';
  const controller = activeRequest ?? new AbortController();
  activeRequest = controller;
  setBusy(true);

  const ensureRenderer = () => {
    if (!renderer) {
      typing.remove();
      replyElement.append(body);
      renderer = createStreamRenderer(body, { timestamps: Boolean(youTubeVideoId(conversation?.url ?? '')) });
    }
  };

  try {
    const reply = await streamReply({
      chain: buildChain(settings, profile, modelOverride),
      language: settings.language,
      providers: settings.providers,
      providerKeys,
      system: buildSystemPrompt(settings.language, settings.role),
      content: withLanguage(content, settings.language),
      sessions: conversation.sessions ?? {},
      transcript: priorTranscript(),
      allowActions: settings.allowActions,
      browserTools: useBrowserTools ? hostBrowserTools(browserTools) : [],
      webhookTools: useBrowserTools ? webhookTools : [],
      webhookHeaders,
      mcpServers: useBrowserTools ? mcpServers : [],
      pageTools: useBrowserTools && settings.pageTools ? await openPageTools() : null,
      mcpHeaders,
      confirmTool: (call) => confirmToolCall(replyElement, call),
      signal: controller.signal,
      onText: (text) => {
        ensureRenderer();
        renderer.push(text);
      },
      onEvent: (event) => {
        if (event.type === 'provider') {
          modelVersion = '';
          activity.textContent = `${providerLabel(settings, event.provider)} · ${event.model}`;
        } else if (event.type === 'model-version') {
          modelVersion = event.version;
          rememberModelVersion(event.provider, event.model, event.version);
        } else if (event.type === 'usage') {
          turnUsage = { input: event.input, output: event.output };
        } else if (event.type === 'activity') {
          activity.textContent = event.label;
        } else if (event.type === 'notice' && event.code === 'tool-limit') {
          replyElement.before(appendMessage('meta', t('chat.toolLimit', { n: event.rounds })));
        } else if (event.type === 'notice' && event.code === 'mcp-failed' && event.local) {
          if (!noticedTools.has(`local|${event.label}`)) {
            noticedTools.add(`local|${event.label}`);
            replyElement.before(appendMessage('meta', t('chat.mcpFailed', { name: event.label, reason: shortReason(event.reason) })));
          }
        } else if (event.type === 'notice' && event.code.startsWith('mcp-')) {
          if (!mcpNotices.has(`${event.code}|${event.label}`)) {
            mcpNotices.add(`${event.code}|${event.label}`);
            replyElement.before(appendMessage('meta', t(`chat.${{ 'mcp-failed': 'mcpFailed', 'mcp-signin': 'mcpSignIn', 'mcp-review': 'mcpReview' }[event.code]}`, { name: event.label, reason: shortReason(event.reason ?? '') })));
          }
        } else if (event.type === 'notice' && event.code === 'tool-access') {
          replyElement.before(appendMessage('meta', t('chat.toolAccess', { name: event.label, host: event.host })));
        } else if (event.type === 'notice' && event.code === 'tool-missing' && !noticedTools.has(event.label)) {
          noticedTools.add(event.label);
          replyElement.before(appendMessage('meta', t('chat.toolMissing', { name: event.label })));
        } else if (event.type === 'fallback' && !(onboardingShown && isMissingHost(event.reason))) {
          if (renderer) {
            renderer = null;
            body.remove();
            replyElement.append(typing);
          }
          const note = appendMessage('meta', t('chat.fallback', { from: providerLabel(settings, event.from), reason: shortReason(event.reason), to: providerLabel(settings, event.to) }));
          replyElement.before(note);
        }
      },
    });

    ensureRenderer();
    await renderer.drain();
    const { markdown, suggestions } = renderer.finish();
    loadMarkdown().then(({ renderDiagrams }) => renderDiagrams(replyElement)).catch(() => {});
    const models = await loadCliModels();
    const versionKey = `${reply.provider}:${reply.model}`;
    const modelLabel = isNativeProvider(reply.provider)
      ? cliModelName(reply.provider, reply.model, { ...models, versions: { ...models.versions, ...(modelVersion ? { [versionKey]: modelVersion } : {}) } }).label
      : reply.model;
    const replyLabel = isBuiltinProvider(reply.provider) ? providerLabel(settings, reply.provider) : `${providerLabel(settings, reply.provider)} · ${modelLabel}`;
    const costNote = t(isBuiltinProvider(reply.provider) ? 'usage.free' : isNativeProvider(reply.provider) ? 'usage.inPlan' : 'usage.api');
    addReplyActions(replyElement, markdown, { providerLabel: replyLabel, suggestions, usage: turnUsage, costNote });
    followBottom();
    if (reply.sessionId) {
      conversation.sessions = { ...conversation.sessions, [reply.provider]: reply.sessionId };
    }
    replyRecords.set(replyElement, await recordMessage('assistant', markdown, { provider: replyLabel, suggestions, ...(turnUsage ? { usage: turnUsage } : {}) }));
    renderContext();
    markFirstAnswer();
    renderUsage();
  } catch (error) {
    const partial = renderer?.finish().markdown ?? '';
    if (!partial) {
      replyElement.remove();
    } else {
      replyRecords.set(replyElement, await recordMessage('assistant', partial));
    }
    ok = false;
    if (controller.signal.aborted) {
      appendMessage('meta', t('chat.stopped'));
    } else {
      const noAi = onboardingShown && isMissingHost(error);
      const errorElement = showError(noAi ? t('error.noAi') : describeError(error), {
        detail: noAi ? t('error.hostMissing') : error?.siteAccess || error?.allSites ? t('permission.otherRoutes') : errorDetail(error),
        action: permissionAction(error),
        retry: async (card) => {
          if (!activeRequest && await runTurn(content, { profile, useBrowserTools })) {
            card.remove();
          }
        },
      });
      if (await needsOnboarding() && !errorElement.querySelector('.error-setup')) {
        offerSetup(errorElement);
      }
    }
  } finally {
    activeRequest = null;
    setBusy(false);
    settleTurn();
  }

  return ok;
}

/**
 * Return the active tab title and URL, or null for non-web tabs.
 * @returns {Promise<{ title: string, url: string } | null>}
 */
async function readActiveTab () {
  try {
    const tab = await getActiveTab();

    return { title: tab.title ?? '', url: tab.url };
  } catch {
    return null;
  }
}

/**
 * Read the active tab for a skill and start a fresh conversation about it.
 * @param {import('./skills.js').Skill} skill
 * @param {string} note
 * @returns {Promise<void>}
 */
async function runSkill (skill, note = '', items = []) {
  const label = skillLabel(skill);
  const shownText = note ? `${label}\n${note}` : label;
  resetThread();
  const questionElement = appendMessage('user', shownText);
  showMessageContext(questionElement, items);
  const status = appendStatus(t('chat.reading'));
  const controller = beginRequest();

  let material;
  try {
    material = await gatherMaterial(skill.needs);
  } catch (error) {
    status.remove();
    showError(describeError(error), { detail: error?.siteAccess || error?.allSites ? t('permission.otherRoutes') : errorDetail(error), action: permissionAction(error), retry: () => runSkill(skill, note, items) });
    endRequest(controller);

    return;
  }
  if (controller.signal.aborted) {
    status.remove();
    appendMessage('meta', t('chat.stopped'));
    endRequest(controller);

    return;
  }

  const sourceLine = `${material.title} · ${t('chat.source')}: ${material.source}${material.truncated ? ` · ${t('chat.truncated')}` : ''}`;
  status.replaceChildren(sourceLine);
  setPageChip(material.title, material.url);

  conversation = createConversation({ title: material.title, url: material.url, preset: label });
  rememberConversation(conversation.id);
  conversation.messages.push({ role: 'user', text: shownText, preset: skill.id, context: items.map(itemSummary), contextText: contextText(items) }, { role: 'meta', text: sourceLine });
  attachUserActions(questionElement, conversation.messages.at(-2));

  const tabLine = describeActiveTab({ title: material.title, url: material.url });
  const request = note ? `${skill.instruction}\n\nExtra request from the user: ${note}` : skill.instruction;
  const textBlock = { type: 'text', text: [`${tabLine}\n${wrapPageContent(material)}`, contextText(items), request].filter(Boolean).join('\n\n') };
  const content = [
    ...(material.screenshotBase64 ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: material.screenshotBase64 } }] : []),
    ...imageBlocks(items),
    textBlock,
  ];

  await runTurn(content, { profile: skill.profile, useBrowserTools: false });
}

/**
 * Show one button per enabled skill above the thread.
 */
function renderSkillButtons () {
  const suggested = suggestedSkill(pageTab?.url, role);
  const enabled = skills.filter((skill) => skill.enabled);
  const ordered = [...enabled.filter((skill) => skill.id === suggested), ...enabled.filter((skill) => skill.id !== suggested)];
  const buttons = ordered.map((skill) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = skill.id === suggested ? 'preset is-suggested' : 'preset';
    button.dataset.preset = skill.id;
    button.title = skill.id === suggested ? `/${skill.slash} · ${t('preset.suggested')}` : `/${skill.slash}`;
    button.textContent = skillLabel(skill);
    button.disabled = Boolean(activeRequest);

    return button;
  });
  presetNav.replaceChildren(...buttons);
  presetNav.hidden = buttons.length === 0;
}

/**
 * Reload skills from storage and refresh the buttons.
 * @returns {Promise<void>}
 */
async function refreshSkills () {
  [skills, { role }] = await Promise.all([loadSkills(), loadSettings()]);
  renderSkillButtons();
}

/**
 * Write a token count compactly, such as 1.2k.
 * @param {number} count
 * @returns {string}
 */
function compactCount (count) {
  return count >= 1000 ? `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}k` : String(count);
}

/**
 * Build the chip for the page the first message will carry, or its excluded form; none once the page was sent.
 * @returns {HTMLElement | null}
 */
function buildPageChip () {
  if (!pageTab || conversation?.messages.some((message) => message.role === 'assistant')) {
    return null;
  }
  if (!pageExcluded) {
    return buildChip({ id: PAGE_CHIP_ID, kind: 'page', name: pageTab.title || pageTab.url, url: pageTab.url, icon: pageTab.icon }, { removable: true });
  }
  const chip = buildChip({ id: PAGE_CHIP_ID, kind: 'page', name: t('context.pageOff') });
  chip.classList.add('is-off');
  const include = document.createElement('button');
  include.type = 'button';
  include.className = 'context-include';
  include.textContent = t('context.pageOn');
  chip.append(include);

  return chip;
}

/**
 * Read the active tab again so the page chip names the page the next message would carry.
 * @returns {Promise<void>}
 */
async function refreshPageTab () {
  const tab = await readActiveTab();
  const [active] = tab ? await chrome.tabs.query({ active: true, currentWindow: true }) : [];
  pageTab = tab ? { ...tab, icon: /^https?:/.test(active?.favIconUrl ?? '') ? active.favIconUrl : undefined } : null;
  renderContext();
  renderSkillButtons();
}

/**
 * Show the tokens of the last reply and of the whole conversation.
 */
function renderUsage () {
  const replies = (conversation?.messages ?? []).filter((message) => message.usage);
  const last = replies.at(-1)?.usage;
  if (!last) {
    usageLabel.textContent = '';
    usageLabel.title = '';
    paintBarExpanded();

    return;
  }
  const total = replies.reduce((sum, message) => sum + message.usage.input + message.usage.output, 0);
  usageLabel.textContent = `↑${compactCount(last.input)} ↓${compactCount(last.output)}`;
  usageLabel.title = t('bar.usage', { input: last.input.toLocaleString(currentLocale()), output: last.output.toLocaleString(currentLocale()), total: total.toLocaleString(currentLocale()) });
  paintBarExpanded();
}

/**
 * Keep an effort the CLI model accepts, else use the model's default or its first effort.
 * @param {{ efforts?: Array<string>, defaultEffort?: string } | undefined} model
 * @param {string} wanted
 * @returns {string}
 */
function supportedEffort (model, wanted) {
  if (!model?.efforts?.length || model.efforts.includes(wanted)) {
    return wanted;
  }

  return model.efforts.includes(model.defaultEffort) ? model.defaultEffort : model.efforts[0];
}

/**
 * List the efforts the model picked in the chat bar accepts; a CLI model falls back to the common four.
 * @param {{ provider: string, model: string }} override
 * @param {Awaited<ReturnType<typeof loadSettings>>} settings
 * @param {Awaited<ReturnType<typeof loadCliModels>>} cliModels
 * @returns {Array<string>}
 */
function overrideEfforts (override, settings, cliModels) {
  if (isNativeProvider(override.provider)) {
    const efforts = cliModels[override.provider].find((model) => model.id === override.model)?.efforts;

    return efforts?.length ? efforts : [...EFFORT_OPTIONS];
  }

  return modelEfforts(settings.providers.find((provider) => provider.id === override.provider), override.model);
}

/**
 * Tell whether the chat bar shows effort, tools and usage, remembering the first answer.
 * People who already enabled a tool or picked a model start open; new people start with the short bar.
 * @param {Array<{ enabled: boolean }>} tools
 * @param {unknown} override
 * @returns {Promise<boolean>}
 */
async function loadBarExpanded (tools, override) {
  const { barExpanded } = await chrome.storage.local.get('barExpanded');
  if (typeof barExpanded === 'boolean') {
    return barExpanded;
  }
  const expanded = Boolean(override) || tools.some((tool) => tool.enabled);
  await chrome.storage.local.set({ barExpanded: expanded });

  return expanded;
}

let barExpanded = true;

/**
 * Show or hide the extra chat bar controls behind the More button, which only appears once two or more controls would hide.
 * @param {boolean} [expanded]
 */
function paintBarExpanded (expanded = barExpanded) {
  barExpanded = expanded;
  const extras = [!effortPicker.hidden, true, Boolean(usageLabel.textContent)].filter(Boolean).length;
  moreChip.hidden = extras < 2;
  composer.classList.toggle('is-compact', !moreChip.hidden && !expanded);
  moreChip.setAttribute('aria-expanded', String(expanded));
  moreChip.title = t(expanded ? 'bar.less' : 'bar.more');
  moreChip.setAttribute('aria-label', moreChip.title);
}

/**
 * Fill the chat bar: model and effort pickers, skill count and browser tools.
 * @returns {Promise<void>}
 */
async function refreshBar () {
  const [settings, tools, webhooks, mcpServers, override, cliModels] = await Promise.all([loadSettings(), loadBrowserTools(), loadWebhookTools(), loadMcpServers(), loadModelOverride(), loadCliModels()]);
  paintBarExpanded(await loadBarExpanded(tools, override));
  modelOverride = override;
  const automatic = buildChain(settings, 'chat')[0];
  const options = [{ value: 'auto', label: t('bar.auto'), hint: automatic ? (isBuiltinProvider(automatic.provider) ? t('provider.builtin') : `${providerLabel(settings, automatic.provider)} · ${isNativeProvider(automatic.provider) ? cliModelName(automatic.provider, automatic.model, cliModels).label : automatic.model}`) : t('bar.noModel') }];
  for (const step of settings.providerChain.filter((item) => item.enabled)) {
    const provider = settings.providers.find((item) => item.id === step.id);
    if (isBuiltinProvider(step.id)) {
      options.push({ value: `${step.id}|${BUILTIN_MODEL}`, label: t('provider.builtin'), hint: t('bar.builtinHint') });
      continue;
    }
    if (isNativeProvider(step.id)) {
      options.push(...cliModels[step.id].map((model) => {
        const name = cliModelName(step.id, model.id, cliModels);

        return { value: `${step.id}|${model.id}`, label: name.label, hint: [providerLabel(settings, step.id), name.version].filter(Boolean).join(' · ') };
      }));
      continue;
    }
    const models = [...new Set([provider?.defaultModel, ...Object.values(settings.taskModels).map((profile) => profile[step.id]?.model), ...(provider?.models ?? [])].filter(Boolean))];
    options.push(...models.map((model) => ({ value: `${step.id}|${model}`, label: model, hint: providerLabel(settings, step.id) })));
  }
  modelPicker.setOptions(options);
  modelPicker.value = override ? `${override.provider}|${override.model}` : 'auto';
  const efforts = override ? overrideEfforts(override, settings, cliModels) : [];
  effortPicker.hidden = efforts.length === 0;
  if (efforts.length) {
    effortPicker.setOptions(effortOptions(efforts));
    effortPicker.value = isNativeProvider(override.provider) ? override.effort ?? 'low' : resolveEffort(efforts, override.effort);
  }
  const enabledNames = [...tools.filter((tool) => tool.enabled).map((tool) => tool.label || tool.name), ...webhooks.filter((hook) => hook.enabled).map((hook) => hook.name), ...mcpServers.filter((server) => server.enabled).map((server) => server.name)];
  toolsChip.textContent = enabledNames.length > 1 ? String(enabledNames.length) : enabledNames[0] ?? t('bar.noTools');
  toolsChip.title = enabledNames.length ? enabledNames.join(', ') : t('bar.noToolsTitle');
  toolsChip.classList.toggle('is-off', enabledNames.length === 0);
  renderToolsPop(tools, webhooks, mcpServers, settings.allowActions);
  paintBarExpanded();
}

/**
 * Render the browser tool, webhook tool and MCP server switches in the tools popover.
 * @param {Array<import('./browser-tools.js').BrowserTool>} tools
 * @param {Array<import('./webhook-tools.js').WebhookTool>} webhooks
 * @param {Array<import('./mcp-tools.js').McpServer>} mcpServers
 * @param {boolean} allowActions
 */
function renderToolsPop (tools, webhooks, mcpServers, allowActions) {
  const switchRow = (icon, label, checked, data) => {
    const row = document.createElement('label');
    row.className = 'tools-row';
    row.innerHTML = `${icon}<span class="tools-label"></span><input type="checkbox" role="switch" class="tools-switch">`;
    row.querySelector('.tools-label').textContent = label;
    const input = row.querySelector('input');
    input.checked = checked;
    Object.assign(input.dataset, data);

    return row;
  };
  const title = document.createElement('div');
  title.className = 'tools-title';
  title.textContent = t('bar.toolsTitle');
  const rows = tools.map((tool) => switchRow(TOOL_ICON, tool.label || tool.name, tool.enabled, { toolId: tool.id }));
  const empty = document.createElement('p');
  empty.className = 'tools-empty';
  empty.textContent = t('bar.noToolsHint');
  const divider = () => Object.assign(document.createElement('div'), { className: 'tools-divider' });
  const webhookTitle = Object.assign(document.createElement('div'), { className: 'tools-title', textContent: t('bar.webhooksTitle') });
  const webhookRows = webhooks.map((hook) => switchRow(TOOL_ICON, hook.name, hook.enabled, { webhookId: hook.id }));
  const webhookGroup = webhookRows.length ? [divider(), webhookTitle, ...webhookRows] : [];
  const mcpTitle = Object.assign(document.createElement('div'), { className: 'tools-title', textContent: t('bar.mcpTitle') });
  const mcpRows = mcpServers.map((server) => switchRow(TOOL_ICON, server.name, server.enabled, { mcpId: server.id }));
  const mcpGroup = mcpRows.length ? [divider(), mcpTitle, ...mcpRows] : [];
  const actions = switchRow(POINTER_ICON, t('options.allowActions'), allowActions, { allowActions: '' });
  const manage = document.createElement('button');
  manage.type = 'button';
  manage.className = 'tools-row tools-manage';
  manage.innerHTML = `${SETTINGS_ICON}<span class="tools-label"></span>`;
  manage.querySelector('.tools-label').textContent = t('bar.manageTools');
  toolsPop.replaceChildren(title, ...(rows.length ? rows : [empty]), ...webhookGroup, ...mcpGroup, divider(), actions, divider(), manage);
}

let onboardingShown = false;

/**
 * Warn when the toggle shortcut is unassigned, and teach it until it fires once, since a browser may swallow the key.
 * @returns {Promise<void>}
 */
async function renderShortcutNotice () {
  const { shortcut, usedAt, noticeHidden } = await readShortcut();
  const missing = !shortcut;
  shortcutNotice.hidden = noticeHidden || usedAt > 0 || (!missing && onboardingShown);
  shortcutNotice.classList.toggle('is-warning', missing);
  shortcutNotice.classList.toggle('is-compact', !missing);
  if (shortcutNotice.hidden) {
    shortcutNotice.replaceChildren();

    return;
  }
  const key = shortcut || suggestedShortcut();
  const title = document.createElement('strong');
  title.textContent = t(missing ? 'shortcut.missingTitle' : 'shortcut.tryTitle', { key });
  const body = document.createElement('p');
  body.textContent = t(missing ? 'shortcut.missingBody' : 'shortcut.tryBody', { key });
  body.hidden = !missing;
  shortcutNotice.title = missing ? '' : body.textContent;
  const steps = document.createElement('ol');
  steps.className = 'shortcut-steps';
  steps.hidden = !missing;
  steps.append(...['shortcut.step1', 'shortcut.step2', 'shortcut.step3'].map((step) => {
    const item = document.createElement('li');
    item.textContent = t(step, { example: isMac() ? '⌥⌘E' : 'Ctrl+Shift+E' });

    return item;
  }));
  const actions = document.createElement('div');
  actions.className = 'shortcut-actions';
  const change = buildActionButton('shortcut-change', '', { shortcutAction: 'change' });
  change.textContent = t(missing ? 'shortcut.set' : 'shortcut.change');
  const dismiss = buildActionButton('shortcut-dismiss', '', { shortcutAction: 'dismiss' });
  dismiss.textContent = t(missing ? 'shortcut.later' : 'shortcut.gotIt');
  actions.append(change, dismiss);
  shortcutNotice.replaceChildren(title, body, steps, actions);
}

shortcutNotice.addEventListener('click', (event) => {
  const action = event.target.closest('[data-shortcut-action]')?.dataset.shortcutAction;
  if (action === 'change') {
    openShortcutSettings();
  } else if (action === 'dismiss') {
    chrome.storage.local.set({ shortcutNoticeHidden: true });
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    renderShortcutNotice();
  }
});
/**
 * Remember that Margin answered once, so extras held back from the first open can appear.
 */
function markFirstAnswer () {
  chrome.storage.local.get('firstAnswerAt').then(({ firstAnswerAt }) => {
    if (!firstAnswerAt) {
      chrome.storage.local.set({ firstAnswerAt: Date.now() });
    }
  });
}

/**
 * Ask once which role the user has, after the first answer and until they pick one here or in Settings.
 * @returns {Promise<void>}
 */
async function renderRoleAsk () {
  const { role, firstAnswerAt } = await chrome.storage.local.get(['role', 'firstAnswerAt']);
  roleAsk.hidden = role !== undefined || !firstAnswerAt;
  if (roleAsk.hidden || roleAsk.childElementCount) {
    return;
  }
  const chips = document.createElement('div');
  chips.className = 'tips-needs role-chips';
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', t('roleAsk.title'));
  for (const item of ROLES) {
    const chip = buildActionButton('role-chip', '', { role: item.id, label: t(item.labelKey) });
    chip.append(Object.assign(document.createElement('span'), { textContent: t(item.labelKey) }));
    chips.append(chip);
  }
  roleAsk.append(
    Object.assign(document.createElement('p'), { className: 'role-ask-title', textContent: t('roleAsk.title') }),
    chips,
    Object.assign(document.createElement('p'), { className: 'role-ask-hint', textContent: t('roleAsk.hint') }),
  );
}

roleAsk.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-role]');
  if (chip) {
    saveSettings({ role: chip.dataset.role });
  }
});

window.addEventListener('focus', () => {
  renderShortcutNotice();
  refreshPageTab();
});
chrome.tabs.onActivated.addListener(() => refreshPageTab());
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete' || changeInfo.title) {
    refreshPageTab();
  }
});
const onboarding = mountOnboarding({
  root: onboardRoot,
  onChange (shown) {
    onboardingShown = shown;
    emptyHint.classList.toggle('onboarding', shown);
    renderToolTips();
    renderShortcutNotice();
  },
  onReady () {
    onboarding.refresh();
    appendMessage('meta', t('onboard.ready'));
    promptInput.focus();
  },
});

/**
 * Fill the empty-chat tips: pick a need, see the tools that unlock it, add one in a click.
 * @returns {Promise<void>}
 */
async function renderToolTips () {
  const [{ toolTipsHidden, firstAnswerAt }, tools] = await Promise.all([chrome.storage.local.get(['toolTipsHidden', 'firstAnswerAt']), loadBrowserTools()]);
  const collapsed = toolTipsHidden ?? !firstAnswerAt;
  toolTips.hidden = collapsed || onboardingShown;
  tipsPill.hidden = !collapsed || onboardingShown;
  if (toolTips.hidden) {
    return;
  }
  const added = new Set(tools.map((tool) => tool.name));
  const need = TOOL_NEEDS.find((item) => item.id === tipNeed) ?? TOOL_NEEDS[0];
  const title = document.createElement('p');
  title.className = 'tips-title';
  title.textContent = t('tips.title');
  const body = document.createElement('p');
  body.className = 'tips-body';
  body.textContent = t('tips.body');
  const needs = document.createElement('div');
  needs.className = 'tips-needs';
  needs.setAttribute('role', 'group');
  for (const item of TOOL_NEEDS) {
    const chip = buildActionButton('tips-need', '', { tipNeed: item.id });
    chip.dataset.label = t(`tips.need.${item.id}`);
    chip.append(Object.assign(document.createElement('span'), { textContent: chip.dataset.label }));
    chip.setAttribute('aria-pressed', String(item.id === need.id));
    needs.append(chip);
  }
  const cardsOf = (items) => items.map((item) => {
    const card = document.createElement('div');
    card.className = 'tips-tool';
    const text = document.createElement('div');
    text.className = 'tips-tool-text';
    const name = document.createElement('strong');
    const what = document.createElement('span');
    let action = null;
    if (item.tool) {
      const tool = RECOMMENDED_TOOLS[item.tool];
      name.textContent = tool.label;
      what.textContent = tool.command === 'npx' ? `${t(`tips.tool.${item.tool}`)} ${t('tips.npx')}` : t(`tips.tool.${item.tool}`);
      const isAdded = added.has(tool.name);
      action = buildActionButton('tips-add', '', { tipTool: item.tool });
      action.textContent = t(isAdded ? 'tips.added' : 'tips.add');
      action.disabled = isAdded;
    } else {
      name.textContent = t(`tips.feature.${item.feature}`);
      what.textContent = t(`tips.feature.${item.feature}Hint`);
      if (item.feature !== 'select') {
        action = buildActionButton('tips-add tips-try', '', { tipFeature: item.feature });
        action.textContent = t('tips.try');
      }
    }
    text.append(name, what);
    card.append(text, ...(action ? [action] : []));

    return card;
  });
  const panels = document.createElement('div');
  panels.className = 'tips-panels';
  panels.append(...TOOL_NEEDS.map((item) => {
    const panel = document.createElement('div');
    panel.className = 'tips-panel';
    panel.inert = item.id !== need.id;
    panel.append(...cardsOf(item.items));

    return panel;
  }));
  const hide = buildActionButton('tips-hide', '');
  hide.textContent = t('tips.hide');
  toolTips.replaceChildren(title, body, needs, panels, hide);
  if (expandTipsNext) {
    expandTipsNext = false;
    expandTips();
  }
}

/**
 * Measure how the tips card maps onto the pill docked at its top, for the collapse and expand motion.
 * @returns {{ origin: string, scale: string }}
 */
function tipsDock () {
  tipsPill.hidden = false;
  tipsPill.classList.add('is-docking');
  const card = toolTips.getBoundingClientRect();
  const pill = tipsPill.getBoundingClientRect();

  return {
    origin: `${pill.left + pill.width / 2 - card.left}px ${pill.top + pill.height / 2 - card.top}px`,
    scale: `scale(${pill.width / card.width}, ${pill.height / card.height})`,
  };
}

/**
 * Keyframes that squeeze the card into the pill: flatten toward it first, then shrink into it.
 * @param {string} scale
 * @returns {Array<Keyframe>}
 */
function genieFrames (scale) {
  return [
    { transform: 'none', opacity: 1, filter: 'blur(0)', borderRadius: '14px' },
    { offset: 0.45, transform: 'scale(0.9, 0.38)', opacity: 0.85, filter: 'blur(0.5px)', borderRadius: '20px' },
    { transform: scale, opacity: 0, filter: 'blur(2px)', borderRadius: '999px' },
  ];
}

/**
 * Pull the tips card into a small pill where it stood, then remember the choice.
 * @returns {Promise<void>}
 */
async function collapseTips () {
  if (!reduceMotion()) {
    const { origin, scale } = tipsDock();
    toolTips.style.transformOrigin = origin;
    const card = toolTips.animate(genieFrames(scale), { duration: TIPS_COLLAPSE_MS, easing: EASE_DRAWER });
    tipsPill.animate([
      { opacity: 0, transform: 'scale(0.94)' },
      { opacity: 1, transform: 'scale(1.03)', offset: 0.55 },
      { opacity: 1, transform: 'scale(1)' },
    ], { duration: 220, delay: TIPS_COLLAPSE_MS * 0.45, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' });
    await card.finished.catch(() => {});
  }
  toolTips.hidden = true;
  toolTips.style.transformOrigin = '';
  tipsPill.classList.remove('is-docking');
  tipsPill.hidden = false;
  await chrome.storage.local.set({ toolTipsHidden: true });
}

/**
 * Grow the tips card back out of the pill.
 * @returns {Promise<void>}
 */
async function expandTips () {
  if (!reduceMotion()) {
    const { origin, scale } = tipsDock();
    toolTips.style.transformOrigin = origin;
    tipsPill.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease', fill: 'forwards' });
    await toolTips.animate(genieFrames(scale).reverse(), { duration: TIPS_EXPAND_MS, easing: EASE_DRAWER }).finished.catch(() => {});
  }
  toolTips.style.transformOrigin = '';
  tipsPill.classList.remove('is-docking');
  tipsPill.getAnimations().forEach((animation) => animation.cancel());
  tipsPill.hidden = true;
}

/**
 * Tell whether the user asked the system for less motion.
 * @returns {boolean}
 */
function reduceMotion () {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Pick the speech recognition language from the interface language.
 * @returns {string}
 */
function speechLanguage () {
  return currentLocale() === 'vi' ? 'vi-VN' : navigator.language || 'en-US';
}

/**
 * Start or stop dictation into the composer.
 */
function toggleDictation () {
  if (recognition) {
    recognition.stop();

    return;
  }
  const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  const session = new Recognition();
  recognition = session;
  session.lang = speechLanguage();
  session.interimResults = true;
  session.continuous = true;
  const base = promptInput.value.trimEnd();
  session.addEventListener('result', (event) => {
    const spoken = [...event.results].map((result) => result[0].transcript).join('');
    promptInput.value = [base, spoken.trim()].filter(Boolean).join(' ');
    updateSendState();
    voiceErrorCard?.remove();
    voiceErrorCard = null;
  });
  session.addEventListener('error', (event) => {
    if (event.error !== 'aborted' && event.error !== 'no-speech') {
      const denied = event.error === 'not-allowed' || event.error === 'service-not-allowed';
      const reason = denied ? 'voice.deniedDetail' : event.error === 'network' ? 'voice.networkDetail' : '';
      voiceErrorCard = showError(t(denied ? 'voice.denied' : event.error === 'network' ? 'voice.network' : 'voice.failed'), {
        detail: [reason && t(reason), t('error.code', { code: event.error })].filter(Boolean).join('\n\n'),
        retry: () => toggleDictation(),
        ...(denied ? { action: { label: t('voice.grant'), run: () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#microphone') }) } } : {}),
      });
    }
  });
  session.addEventListener('end', () => {
    if (recognition === session) {
      recognition = null;
    }
    micButton.classList.remove('is-listening');
    micButton.setAttribute('aria-pressed', 'false');
    promptInput.focus();
  });
  session.start();
  micButton.classList.add('is-listening');
  micButton.setAttribute('aria-pressed', 'true');
}

/**
 * Close the slash and mention list.
 */
function closeMenu () {
  slashMenu.hidden = true;
  menu = null;
  promptInput.element.setAttribute('aria-expanded', 'false');
  promptInput.element.removeAttribute('aria-activedescendant');
}

/**
 * Highlight one menu option and keep it in view.
 * @param {number} index
 */
function setMenuActive (index) {
  menu.active = (index + menu.options.length) % menu.options.length;
  for (const [position, option] of [...slashMenu.children].entries()) {
    option.classList.toggle('is-active', position === menu.active);
    option.setAttribute('aria-selected', String(position === menu.active));
  }
  slashMenu.children[menu.active]?.scrollIntoView({ block: 'nearest' });
  promptInput.element.setAttribute('aria-activedescendant', `slash-opt-${menu.active}`);
}

/**
 * Show menu options, each with a leading token and a label.
 * @param {'slash' | 'mention'} mode
 * @param {Array<{ token: string, label: string, hint?: string, icon?: string, color?: string, added?: boolean, pick: () => void }>} options icon is a favicon URL, color a tab group color
 */
function showMenu (mode, options) {
  if (options.length === 0) {
    closeMenu();

    return;
  }
  menu = { mode, options, active: 0 };
  slashMenu.replaceChildren(...options.map((entry, index) => {
    const option = document.createElement('div');
    option.className = 'dd-opt';
    option.id = `slash-opt-${index}`;
    option.setAttribute('role', 'option');
    option.dataset.index = String(index);
    option.innerHTML = '<span class="slash-command"></span><span class="dd-opt-text"><span class="dd-opt-label"></span><span class="dd-opt-hint"></span></span>';
    option.querySelector('.slash-command').textContent = entry.token;
    if (mode === 'mention') {
      option.querySelector('.slash-command').classList.add('is-mention');
      option.querySelector('.slash-command').after(buildMentionIcon(entry));
      if (entry.added) {
        option.classList.add('is-added');
        option.insertAdjacentHTML('beforeend', `<span class="mention-added" aria-hidden="true">${CHECK_ICON}</span>`);
      }
    }
    option.querySelector('.dd-opt-label').textContent = entry.label;
    option.querySelector('.dd-opt-hint').textContent = entry.hint ?? '';

    return option;
  }));
  slashMenu.hidden = false;
  promptInput.element.setAttribute('aria-expanded', 'true');
  setMenuActive(0);
}

/**
 * Build the site favicon, or the group color badge, shown beside a mention option.
 * @param {{ icon?: string, color?: string }} entry
 * @returns {HTMLElement}
 */
function buildMentionIcon ({ icon, color }) {
  const holder = document.createElement('span');
  holder.className = 'mention-icon';
  if (color) {
    holder.classList.add('is-group');
    holder.dataset.color = color;
    holder.innerHTML = TAB_ICON;

    return holder;
  }
  holder.innerHTML = GLOBE_ICON;
  if (/^(https?|data):/.test(icon ?? '')) {
    const image = document.createElement('img');
    image.alt = '';
    image.src = icon;
    image.addEventListener('load', () => holder.replaceChildren(image));
  }

  return holder;
}

/**
 * Return the @word being typed right before the caret, if any.
 * @returns {{ length: number, query: string } | null}
 */
function mentionAtCaret () {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(promptInput.textBeforeCaret());

  return match ? { length: match[1].length + 1, query: match[1].toLowerCase() } : null;
}

/**
 * Remove the typed @word from the composer.
 * @param {number} length
 */
function dropMentionToken (length) {
  promptInput.deleteBeforeCaret(length);
  updateSendState();
}

/**
 * Offer the enabled skills after a leading slash, or the open tabs and tab groups after an @.
 */
async function updateMenu () {
  const slash = /^\/(\S*)$/.exec(promptInput.text);
  if (slash) {
    const query = slash[1].toLowerCase();
    showMenu('slash', skills
      .filter((skill) => skill.enabled && (skill.slash.startsWith(query) || skillLabel(skill).toLowerCase().includes(query)))
      .map((skill) => ({ token: `/${skill.slash}`, label: skillLabel(skill), pick: () => {
        promptInput.setText(`/${skill.slash} `);
        updateSendState();
      } })));

    return;
  }
  const mention = mentionAtCaret();
  if (!mention) {
    closeMenu();

    return;
  }
  const { tabs, groups, hidden } = await listMentionTargets();
  const current = mentionAtCaret();
  if (!current || current.query !== mention.query) {
    return;
  }
  const matches = (text) => text.toLowerCase().includes(mention.query);
  const attached = new Set(contextItems.filter((item) => item.kind === 'tab').map((item) => item.url));
  const addedHint = (count, total, hint) => (count === 0 ? hint : count === total ? `${t('mention.added')} · ${hint}` : `${t('mention.addedSome', { n: count, total })} · ${hint}`);
  const pickTabs = (picked) => () => {
    dropMentionToken(mention.length);
    if (picked.every((tab) => attached.has(tab.url))) {
      removeContextWhere((item) => item.kind === 'tab' && picked.some((tab) => tab.url === item.url));

      return;
    }
    for (const tab of picked.filter((tab) => !attached.has(tab.url))) {
      addTabItem(tab);
    }
  };
  showMenu('mention', [
    ...groups.filter((group) => matches(group.title)).map((group) => {
      const count = group.tabs.filter((tab) => attached.has(tab.url)).length;

      return { token: '@', label: group.title, hint: addedHint(count, group.tabs.length, t('mention.group', { n: group.tabs.length })), color: group.color, added: count === group.tabs.length, pick: pickTabs(group.tabs) };
    }),
    ...tabs.filter((tab) => matches(`${tab.title} ${tab.url}`)).map((tab) => ({ token: '@', label: tab.title || tab.url, hint: addedHint(attached.has(tab.url) ? 1 : 0, 1, new URL(tab.url).host), icon: tab.favIconUrl, added: attached.has(tab.url), pick: pickTabs([tab]) })),
  ].slice(0, 30).concat(hidden ? [{ token: '@', label: t('permission.allowAllSites'), hint: t('mention.hiddenTabs', { n: hidden }), pick: () => {
    dropMentionToken(mention.length);
    setAllSites(true).catch(() => false);
  } }] : []));
}

/**
 * Run the highlighted or clicked menu option.
 * @param {number} index
 */
function pickMenu (index) {
  const entry = menu?.options[index];
  if (!entry) {
    return;
  }
  closeMenu();
  entry.pick();
  promptInput.focus();
}

/**
 * List the web tabs of this window and its tab groups for @ mentions.
 * Tabs whose address Chrome hides are counted, so the menu can offer every-site access instead.
 * @returns {Promise<{ tabs: Array<chrome.tabs.Tab>, groups: Array<{ title: string, tabs: Array<chrome.tabs.Tab> }>, hidden: number }>}
 */
async function listMentionTargets () {
  const all = await chrome.tabs.query({ currentWindow: true });
  const tabs = all.filter((tab) => /^https?:/.test(tab.url ?? ''));
  const hidden = await hasAllSites() ? 0 : all.filter((tab) => tab.url === undefined).length;
  let groups = [];
  try {
    const found = await chrome.tabGroups.query({ windowId: chrome.windows.WINDOW_ID_CURRENT });
    groups = found.map((group) => ({ title: group.title || t('mention.unnamedGroup'), color: group.color, tabs: tabs.filter((tab) => tab.groupId === group.id) })).filter((group) => group.tabs.length);
  } catch {
    // noop
  }

  return { tabs, groups, hidden };
}

/**
 * Show the context chips above the composer.
 */
function renderContext () {
  const pageChip = buildPageChip();
  contextList.replaceChildren(...(pageChip ? [pageChip] : []), ...contextItems.map((item) => buildChip(item, { removable: true })));
  contextList.hidden = contextList.childElementCount === 0;
  updateSendState();
}

/**
 * Add a placeholder chip, then replace it with the item once it has been read.
 * @param {string} name
 * @param {string} kind
 * @param {() => Promise<import('./context-items.js').ContextItem>} read
 * @param {{ key?: string, url?: string, icon?: string }} [fields] shown on the placeholder, key spots the same file twice
 * @returns {Promise<void>}
 */
async function addContext (name, kind, read, fields = {}) {
  const placeholder = makeItem({ kind, name, loading: true, ...fields });
  contextItems.push(placeholder);
  renderContext();
  try {
    const item = await read();
    const index = contextItems.indexOf(placeholder);
    if (index !== -1) {
      contextItems.splice(index, 1, item);
    }
  } catch (error) {
    placeholder.loading = false;
    placeholder.error = error.message;
    if (error.siteAccess) {
      showError(error.message, {
        detail: t('permission.otherRoutes'),
        action: permissionAction(error),
        retry: (card) => {
          card.remove();
          removeContextWhere((item) => item === placeholder);
          addContext(name, kind, read, fields);
        },
      });
    }
  }
  renderContext();
}

/**
 * Attach files picked, dropped or pasted into the composer.
 * @param {Iterable<File>} files
 */
function addFiles (files) {
  for (const file of files) {
    const key = `file:${file.name}:${file.size}`;
    const existing = contextItems.find((item) => item.key === key);
    if (existing) {
      flashChip(existing.id);
      continue;
    }
    addContext(file.name || 'file', file.type.startsWith('image/') ? 'image' : 'file', async () => ({ ...await readFileItem(file), key }), { key });
  }
}

/**
 * Point at a chip that is already attached instead of adding it twice.
 * @param {string} id
 */
function flashChip (id) {
  const chip = contextList.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!chip) {
    return;
  }
  chip.classList.remove('is-flash');
  void chip.offsetWidth;
  chip.classList.add('is-flash');
  chip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/**
 * Drop the context chips that match, including ones still loading.
 * @param {(item: import('./context-items.js').ContextItem) => boolean} predicate
 */
function removeContextWhere (predicate) {
  for (let index = contextItems.length - 1; index >= 0; index -= 1) {
    if (predicate(contextItems[index])) {
      contextItems.splice(index, 1);
    }
  }
  renderContext();
}

/**
 * Attach the readable content of another tab.
 * @param {chrome.tabs.Tab} tab
 */
function addTabItem (tab) {
  const existing = contextItems.find((item) => item.kind === 'tab' && item.url === tab.url);
  if (existing) {
    flashChip(existing.id);

    return;
  }
  const icon = /^https?:/.test(tab.favIconUrl ?? '') || (tab.favIconUrl?.startsWith('data:image/') && tab.favIconUrl.length < MAX_FAVICON_DATA) ? tab.favIconUrl : undefined;
  addContext(tab.title || tab.url, 'tab', async () => {
    const material = await readTabMaterial(tab);

    return makeItem({ kind: 'tab', name: material.title || tab.title || tab.url, url: tab.url, icon, text: `${material.kind === 'youtube-transcript' ? 'YouTube transcript\n' : ''}${material.body}`, truncated: material.truncated });
  }, { url: tab.url, icon });
}

/**
 * Take the ready context items for one message and clear the chips.
 * @returns {Array<import('./context-items.js').ContextItem>}
 */
function takeContext () {
  const ready = contextItems.filter((item) => !item.loading && !item.error);
  contextItems.length = 0;
  renderContext();

  return ready;
}

/**
 * Show what was attached under a user message.
 * @param {HTMLElement} element
 * @param {Array<import('./attachments.js').Attachment>} attachments
 */
function showMessageContext (element, attachments) {
  if (attachments?.length) {
    element.append(buildMessageContext(attachments));
  }
}

/**
 * Tell whether the first provider for chat is a CLI that can resume this conversation, so page text need not be re-sent.
 * @returns {Promise<boolean>}
 */
async function primaryKeepsSession () {
  const [primary] = buildChain(await loadSettings(), 'chat', modelOverride);

  return Boolean(primary && isNativeProvider(primary.provider)) && Object.values(conversation?.sessions ?? {}).some(Boolean);
}

/**
 * Send a follow-up question, attaching page text when the conversation is new.
 * @param {string} question
 * @returns {Promise<void>}
 */
async function sendFollowUp (question, items = []) {
  stickToBottom = true;
  const questionElement = appendMessage('user', question);
  showMessageContext(questionElement, items);
  const controller = beginRequest();
  const hasSession = await primaryKeepsSession();
  const extra = { context: items.map(itemSummary), contextText: contextText(items) };
  const withItems = (text) => {
    const images = imageBlocks(items);

    return images.length ? [...images, { type: 'text', text }] : text;
  };

  if (hasSession && conversation.messages.some((message) => message.role === 'assistant')) {
    await recordMessage('user', question, extra);
    itemsOfMessage.set(conversation.messages.at(-1), items);
    attachUserActions(questionElement, conversation.messages.at(-1));
    const tabLine = pageExcluded ? '' : describeActiveTab(await readActiveTab());
    await runTurn(withItems([tabLine, extra.contextText, question].filter(Boolean).join('\n\n')), { profile: 'chat', useBrowserTools: true });

    return;
  }

  let content = [extra.contextText, question].filter(Boolean).join('\n\n');
  let origin = { title: question.slice(0, 80), url: '', preset: taskLabel('chat') };
  if (pageExcluded) {
    appendMessage('meta', t('chat.pageExcluded'));
  } else {
    try {
      const material = await gatherMaterial('page');
      setPageChip(material.title, material.url);
      content = [`${describeActiveTab({ title: material.title, url: material.url })}\n${wrapPageContent(material)}`, extra.contextText, question].filter(Boolean).join('\n\n');
      origin = { title: material.title, url: material.url, preset: taskLabel('chat') };
    } catch (error) {
      if (error.siteAccess) {
        appendMessage('meta', t('chat.noSiteAccess', { host: hostOf(error.siteAccess) }));
      } else if (error.allSites) {
        appendMessage('meta', t('chat.tabHidden'));
      }
    }
  }
  if (controller.signal.aborted) {
    appendMessage('meta', t('chat.stopped'));
    endRequest(controller);

    return;
  }
  if (!conversation) {
    conversation = createConversation(origin);
    rememberConversation(conversation.id);
  }
  await recordMessage('user', question, extra);
  itemsOfMessage.set(conversation.messages.at(-1), items);
  attachUserActions(questionElement, conversation.messages.at(-1));
  await runTurn(withItems(content), { profile: 'chat', useBrowserTools: true });
}

/**
 * Clear the thread back to the empty state.
 */
function resetThread () {
  chatBack.hidden = true;
  activeRequest?.abort();
  conversation = null;
  rememberConversation(null);
  stickToBottom = true;
  thread.replaceChildren(emptyHint);
  emptyHint.hidden = false;
  jumpButton.classList.remove('visible');
  setPageChip(t('app.newChat'), '');
  pageExcluded = false;
  refreshPageTab();
  onboarding.refresh();
}

/**
 * Add a button under an error that opens the free setup, for users with no working AI yet.
 * @param {HTMLElement} errorElement
 */
function offerSetup (errorElement) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'error-setup';
  button.textContent = t('onboard.offer');
  button.addEventListener('click', () => {
    resetThread();
    onboardRoot.querySelector('button, input')?.focus();
  });
  (errorElement.querySelector('.error-actions') ?? errorElement).append(button);
}

/**
 * Show a stored conversation in the chat view so it can be continued.
 * @param {import('./history-store.js').Conversation} stored
 */
async function openConversation (stored) {
  const { markdownToFragment, renderDiagrams } = await loadMarkdown();
  resetThread();
  conversation = structuredClone(stored);
  rememberConversation(conversation.id);
  conversation.sessions ??= stored.sessionId ? { claude: stored.sessionId } : {};
  setPageChip(stored.title, stored.url);
  const lastAssistant = conversation.messages.findLast((message) => message.role === 'assistant');
  for (const message of conversation.messages) {
    const element = appendMessage(message.role, message.role === 'assistant' ? '' : message.text, { animate: false });
    if (message.role === 'user') {
      showMessageContext(element, withAttachmentText(message.context ?? [], message.contextText));
      attachUserActions(element, message);
    } else if (message.role === 'assistant') {
      const body = document.createElement('div');
      body.append(markdownToFragment(message.text, { timestamps: Boolean(youTubeVideoId(stored.url ?? '')) }));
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
  showView('chat');
  stickToBottom = true;
  followBottom();
  renderUsage();
}

/**
 * Format a timestamp as a short Vietnamese relative time.
 * @param {number} timestamp
 * @returns {string}
 */
function formatRelativeTime (timestamp) {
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
function dayGroup (timestamp) {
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
function buildHistoryItem (stored) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = stored.id === conversation?.id ? 'history-item current' : 'history-item';

  const title = document.createElement('span');
  title.className = 'history-title';
  title.textContent = stored.title || t('history.untitled');

  const host = stored.url ? new URL(stored.url).hostname.replace(/^www\./, '') : '';
  const meta = document.createElement('span');
  meta.className = 'history-meta';
  meta.textContent = [stored.preset, host, formatRelativeTime(stored.updatedAt)].filter(Boolean).join(' · ');

  const remove = document.createElement('span');
  remove.className = 'history-delete';
  remove.role = 'button';
  remove.tabIndex = 0;
  remove.title = t('history.delete');
  remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  remove.addEventListener('click', async (event) => {
    event.stopPropagation();
    await removeConversation(stored.id);
    if (stored.id === conversation?.id) {
      resetThread();
    }
    renderHistory();
  });

  item.append(title, meta, remove);
  item.addEventListener('click', async () => {
    await openConversation(stored);
    chatBack.hidden = false;
  });

  return item;
}

/**
 * Render the history list, filtered by the search box.
 * @returns {Promise<void>}
 */
async function renderHistory ({ stagger = false } = {}) {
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
  [...fragment.children].forEach((element, index) => element.style.setProperty('--index', String(index)));
  historyList.classList.toggle('stagger', stagger);
  historyList.replaceChildren(fragment);
}

/**
 * Switch between the chat and history views.
 * @param {'chat' | 'history'} view
 */
function showView (view) {
  const showHistory = view === 'history';
  historyView.hidden = !showHistory;
  chatView.hidden = showHistory;
  historyToggle.setAttribute('aria-pressed', String(showHistory));
  if (showHistory) {
    chatBack.hidden = true;
    renderHistory({ stagger: true });
    historySearch.focus();
  } else {
    promptInput.focus();
  }
}

if (embedded) {
  document.documentElement.classList.add('embedded');
  window.addEventListener('message', (event) => {
    if (event.source === window.parent && event.data?.type === 'margin:opened' && historyView.hidden) {
      promptInput.focus();
    }
  });
  resumeConversation();
} else {
  connectToBackground();
}
updateSendState();
promptInput.focus();
requestIdleCallback(() => loadMarkdown());

thread.addEventListener('scroll', () => {
  const distance = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
  stickToBottom = distance < STICKY_THRESHOLD_PX;
  jumpButton.classList.toggle('visible', !stickToBottom);
}, { passive: true });

new ResizeObserver(followBottom).observe(thread);
new MutationObserver(followBottom).observe(thread, { childList: true, subtree: true, characterData: true });

thread.addEventListener('click', (event) => {
  const codeExpand = event.target.closest('.code-expand');
  if (codeExpand) {
    loadMarkdown().then(({ toggleCodeBlock }) => toggleCodeBlock(codeExpand));

    return;
  }
  const diagramToggle = event.target.closest('.diagram-toggle');
  if (diagramToggle) {
    loadMarkdown().then(({ toggleDiagramCode }) => toggleDiagramCode(diagramToggle));

    return;
  }
  const codeCopy = event.target.closest('.code-copy');
  if (codeCopy) {
    loadMarkdown().then(({ copyCodeBlock }) => copyCodeBlock(codeCopy));

    return;
  }
  const followUp = event.target.closest('.quick-action, .suggestion');
  if (followUp) {
    submitText(followUp.dataset.prompt);

    return;
  }
  const userAction = event.target.closest('[data-user-action]');
  if (userAction) {
    runUserAction(userAction);

    return;
  }
  const timestamp = event.target.closest('.timestamp');
  if (timestamp && conversation?.url) {
    const seek = (card) => seekVideo(conversation.url, Number(timestamp.dataset.seconds)).then(() => card?.remove(), (error) => {
      showError(t('chat.timestampFailed', { time: timestamp.textContent }), { detail: errorDetail(error), retry: seek });
    });
    seek();
  }
});

jumpButton.addEventListener('click', () => {
  stickToBottom = true;
  thread.scrollTo({ top: thread.scrollHeight, behavior: 'smooth' });
});

queueList.addEventListener('click', (event) => {
  const row = event.target.closest('.queued');
  if (!row) {
    return;
  }
  const [{ text, items }] = queue.splice(Number(row.dataset.index), 1);
  renderQueue();
  if (event.target.closest('.queued-edit')) {
    contextItems.push(...items);
    renderContext();
    promptInput.value = text;
    updateSendState();
    promptInput.focus();
  }
});

presetNav.addEventListener('click', (event) => {
  const skill = skills.find((item) => item.id === event.target.closest('.preset')?.dataset.preset);
  if (skill && !activeRequest) {
    runSkill(skill);
  }
});

slashMenu.addEventListener('pointerdown', (event) => event.preventDefault());
slashMenu.addEventListener('click', (event) => {
  const option = event.target.closest('.dd-opt');
  if (option) {
    pickMenu(Number(option.dataset.index));
  }
});

installAttachmentPreview(contextList, thread);
contextList.addEventListener('click', (event) => {
  const chip = event.target.closest('.context-remove, .context-include')?.closest('.context-chip');
  if (chip?.dataset.id === PAGE_CHIP_ID) {
    pageExcluded = !pageExcluded;
    renderContext();
    promptInput.focus();
  } else if (chip) {
    contextItems.splice(contextItems.findIndex((item) => item.id === chip.dataset.id), 1);
    renderContext();
    promptInput.focus();
  }
});

document.getElementById('attach').addEventListener('click', () => fileInput.click());
composer.addEventListener('pointerdown', (event) => {
  if (promptInput.element.contains(event.target) || event.target.closest('button, input, a, .dd, .context-chip, .slash-menu, [popover]')) {
    return;
  }
  event.preventDefault();
  promptInput.focus();
});
fileInput.addEventListener('change', () => {
  addFiles(fileInput.files);
  fileInput.value = '';
});
composer.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) {
    event.preventDefault();
    composer.classList.add('is-dropping');
  }
});
composer.addEventListener('dragleave', () => composer.classList.remove('is-dropping'));
composer.addEventListener('drop', (event) => {
  composer.classList.remove('is-dropping');
  if (event.dataTransfer?.files.length) {
    event.preventDefault();
    addFiles(event.dataTransfer.files);
  }
});
thread.addEventListener('change', async (event) => {
  const box = event.target.closest('.task-check');
  const reply = box?.closest('.message.assistant');
  const record = reply && replyRecords.get(reply);
  if (!record || !conversation) {
    return;
  }
  const index = [...reply.querySelectorAll('.task-check')].indexOf(box);
  const { toggleTask } = await loadMarkdown();
  const text = toggleTask(record.text, index, box.checked, reply.querySelectorAll('.task-check').length);
  if (text !== null) {
    record.text = text;
    await saveConversation(conversation);
  }
});

/**
 * Attach files pasted into the composer.
 * @param {ClipboardEvent} event
 * @returns {boolean} whether the paste held files
 */
function pasteFiles (event) {
  const files = [...(event.clipboardData?.files ?? [])];
  if (files.length) {
    addFiles(files);
  }

  return files.length > 0;
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent || event.data?.type !== 'margin:selection' || typeof event.data.text !== 'string') {
    return;
  }
  const item = selectionItem(event.data.text, String(event.data.url ?? ''));
  const index = contextItems.findIndex((existing) => existing.kind === 'selection');
  if (index === -1) {
    contextItems.push(item);
  } else {
    contextItems.splice(index, 1, item);
  }
  renderContext();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') {
    return;
  }
  if (changes.skills || changes.role) {
    refreshSkills().then(refreshBar);
  } else if (['providers', 'providerChain', 'taskModels', 'browserTools', 'webhookTools', 'mcpServers', 'allowActions', 'modelOverride', 'cliModels', 'modelVersions', 'toolTipsHidden', 'barExpanded'].some((key) => changes[key])) {
    refreshBar();
  }
  if (changes.browserTools || changes.toolTipsHidden || changes.firstAnswerAt) {
    renderToolTips();
  }
  if (changes.providers || changes.providerChain) {
    onboarding.refresh();
  }
  if (changes.role || changes.firstAnswerAt) {
    renderRoleAsk();
  }
  if (changes.shortcutUsedAt || changes.shortcutNoticeHidden) {
    renderShortcutNotice();
  }
});

modelPicker.addEventListener('change', async () => {
  if (modelPicker.value === 'auto') {
    await saveModelOverride(null);

    return;
  }
  const [provider, ...rest] = modelPicker.value.split('|');
  const model = rest.join('|');
  const [settings, models] = await Promise.all([loadSettings(), loadCliModels()]);
  const wanted = settings.taskModels.chat[provider]?.effort;
  const apiEfforts = isNativeProvider(provider) ? [] : modelEfforts(settings.providers.find((item) => item.id === provider), model);
  const effort = isNativeProvider(provider) ? supportedEffort(models[provider].find((item) => item.id === model), wanted ?? 'low') : resolveEffort(apiEfforts, wanted);
  await saveModelOverride({ provider, model, ...(effort ? { effort } : {}) });
});
moreChip.addEventListener('click', () => {
  chrome.storage.local.set({ barExpanded: moreChip.getAttribute('aria-expanded') !== 'true' });
});
effortPicker.addEventListener('change', async () => {
  if (modelOverride) {
    await saveModelOverride({ ...modelOverride, effort: effortPicker.value });
  }
});
tipsPill.addEventListener('click', () => {
  expandTipsNext = true;
  chrome.storage.local.set({ toolTipsHidden: false });
});
toolTips.addEventListener('click', async (event) => {
  const need = event.target.closest('[data-tip-need]');
  const add = event.target.closest('[data-tip-tool]');
  const feature = event.target.closest('[data-tip-feature]');
  if (feature?.dataset.tipFeature === 'attach') {
    fileInput.click();
  } else if (feature?.dataset.tipFeature === 'mention') {
    promptInput.setText('@');
    promptInput.focus();
    updateSendState();
    updateMenu();
  } else if (need) {
    tipNeed = need.dataset.tipNeed;
    renderToolTips();
  } else if (add) {
    const tools = await loadBrowserTools();
    const tool = recommendedTool(add.dataset.tipTool);
    if (!tools.some((item) => item.name === tool.name)) {
      await saveBrowserTools([...tools, tool]);
    }
  } else if (event.target.closest('.tips-hide')) {
    await collapseTips();
  }
});
toolsPop.addEventListener('beforetoggle', (event) => {
  if (event.newState === 'open') {
    const chip = toolsChip.getBoundingClientRect();
    toolsPop.style.left = `${Math.max(8, chip.left)}px`;
    toolsPop.style.bottom = `${innerHeight - chip.top + 6}px`;
  }
});
toolsPop.addEventListener('toggle', (event) => {
  if (event.newState === 'open') {
    toolsPop.style.left = `${Math.max(8, Math.min(toolsChip.getBoundingClientRect().left, innerWidth - toolsPop.offsetWidth - 8))}px`;
  }
});

toolsPop.addEventListener('change', async (event) => {
  if (event.target.dataset.allowActions !== undefined) {
    await saveSettings({ allowActions: event.target.checked });

    return;
  }
  if (event.target.dataset.mcpId !== undefined) {
    const servers = await loadMcpServers();
    const server = servers.find((item) => item.id === event.target.dataset.mcpId);
    if (server) {
      server.enabled = event.target.checked;
      await saveMcpServers(servers);
    }

    return;
  }
  if (event.target.dataset.webhookId !== undefined) {
    const webhooks = await loadWebhookTools();
    const hook = webhooks.find((item) => item.id === event.target.dataset.webhookId);
    if (hook) {
      hook.enabled = event.target.checked;
      await saveWebhookTools(webhooks);
    }

    return;
  }
  const tools = await loadBrowserTools();
  const tool = tools.find((item) => item.id === event.target.dataset.toolId);
  if (tool) {
    tool.enabled = event.target.checked;
    await saveBrowserTools(tools);
  }
});
toolsPop.addEventListener('click', (event) => {
  if (event.target.closest('.tools-manage')) {
    chrome.runtime.openOptionsPage();
  }
});
micButton.hidden = !(globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition);
micButton.addEventListener('click', toggleDictation);

composer.addEventListener('submit', (event) => {
  event.preventDefault();
  const question = promptInput.value.trim();
  const hasContext = contextItems.some((item) => !item.loading && !item.error);
  if (!question && !hasContext) {
    stopAll();

    return;
  }
  promptInput.setText('');
  closeMenu();
  submitText(question || t('context.defaultQuestion'), takeContext());
});

/**
 * Drive the slash and mention list from the keyboard.
 * @param {KeyboardEvent} event
 * @returns {boolean} whether the key was handled
 */
function handleMenuKey (event) {
  if (!menu || event.isComposing) {
    return false;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    setMenuActive(menu.active + (event.key === 'ArrowDown' ? 1 : -1));

    return true;
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    pickMenu(menu.active);

    return true;
  }
  if (event.key === 'Escape') {
    event.stopPropagation();
    closeMenu();

    return true;
  }

  return false;
}

document.addEventListener('keydown', (event) => {
  if (!embedded && event.metaKey && event.key.toLowerCase() === 'e') {
    event.preventDefault();
    closePanel();
  } else if (event.key === 'Escape' && !historyView.hidden) {
    showView('chat');
  }
});

document.getElementById('close-panel').addEventListener('click', closePanel);

const fullButton = document.getElementById('toggle-full');
fullButton.addEventListener('click', () => {
  const full = !document.documentElement.classList.contains('full');
  document.documentElement.classList.toggle('full', full);
  fullButton.setAttribute('aria-pressed', String(full));
  fullButton.title = t(full ? 'toolbar.collapse' : 'toolbar.expand');
  window.parent.postMessage({ type: 'margin:set-full', full }, '*');
});

historyToggle.addEventListener('click', () => {
  showView(historyView.hidden ? 'history' : 'chat');
});
chatBack.addEventListener('click', () => showView('history'));
document.getElementById('history-back').addEventListener('click', () => {
  showView('chat');
});
historyView.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.defaultPrevented) {
    showView('chat');
  }
});
historySearch.addEventListener('input', () => renderHistory());

document.getElementById('new-chat').addEventListener('click', () => {
  resetThread();
  showView('chat');
});

document.getElementById('open-options').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

installTooltips();
await refreshSkills();
await refreshBar();
await renderRoleAsk();
await refreshPageTab();
await onboarding.refresh();
syncCliModels().catch(() => {});
