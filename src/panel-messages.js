import { CHECK_ICON, COPY_ICON, emptyHint, loadMarkdown, MARKDOWN_HINT, presetNav, replyRecords, SHARE_ICON, SPARKLE_ICON, THUMB_DOWN_ICON, THUMB_UP_ICON, thread } from './panel-dom.js';
import { followBottom, isOnboardingLocked, syncOnboardingLock } from './panel-session.js';
import { currentLocale, t } from './i18n.js';
import { tablesToTsv } from './table-export.js';
import { compactCount } from './panel-bar.js';
import { buildDesignMdCard, extractDesignMd, withoutDownloadAsks } from './design-md.js';
import { countChange, saveConversation, undoInPendingSaves } from './history-store.js';
import { leaveDeletedChat, saveChange, setField, touchConversation } from './panel-persist.js';
import { applyReadOnly, flushClaims, noteConflict } from './panel-claim.js';
import { state } from './panel-state.js';
import { buildImageCopyButton, buildTableCopyButton, downloadBlob, saveMarkdown, shareReply } from './panel-reply-export.js';
import { closeFeedbackForm, openFeedbackForm } from './panel-feedback.js';
import { renderContext } from './panel-composer.js';

export { downloadBlob, saveMarkdown, shareReply };

/**
 * Build a message element that holds its text as typed.
 * @param {'user' | 'assistant' | 'meta' | 'error'} role
 * @param {string} text
 * @returns {HTMLElement}
 */
function createMessage (role, text) {
  const element = document.createElement('div');
  element.className = `message ${role}`;
  element.textContent = text;

  return element;
}

/**
 * Build a stored message outside the thread, leaving a user message as typed when its Markdown cannot be parsed.
 * @param {'user' | 'assistant' | 'meta' | 'error'} role
 * @param {string} text
 * @param {typeof import('./markdown.js').markdownToFragment} markdownToFragment
 * @returns {HTMLElement}
 */
export function buildStoredMessage (role, text, markdownToFragment) {
  const element = createMessage(role, text);
  if (role === 'user' && MARKDOWN_HINT.test(text)) {
    try {
      fillUserMarkdown(element, text, markdownToFragment);
    } catch (error) {
      console.warn('Margin shows a message as typed because its Markdown failed to parse.', error);
    }
  }

  return element;
}

/**
 * Append a new message element to the thread and return it.
 * @param {'user' | 'assistant' | 'meta' | 'error'} role
 * @param {string} text
 * @returns {HTMLElement}
 */
export function appendMessage (role, text = '') {
  emptyHint.hidden = true;
  syncOnboardingLock();
  const element = createMessage(role, text);
  element.classList.add('enter');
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
  fillUserMarkdown(element, text, markdownToFragment);
}

/**
 * Replace the plain text of a user message with its Markdown, unless something else already took its place.
 * @param {HTMLElement} element
 * @param {string} text
 * @param {typeof import('./markdown.js').markdownToFragment} markdownToFragment
 */
function fillUserMarkdown (element, text, markdownToFragment) {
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
export function appendStatus (text) {
  const element = appendMessage('meta');
  const spinner = document.createElement('span');
  spinner.className = 'spinner';
  const label = document.createElement('span');
  label.textContent = text;
  element.append(spinner, label);

  return element;
}

/**
 * Build one small action button for the reply toolbar.
 * @param {string} className
 * @param {string} html
 * @param {Record<string, string>} data
 * @returns {HTMLButtonElement}
 */
export function buildActionButton (className, html, data = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.innerHTML = html;
  Object.assign(button.dataset, data);

  return button;
}

/**
 * Build the like or dislike button of a reply; pressing the pressed one clears the rating.
 * @param {HTMLElement} element
 * @param {'up' | 'down'} rating
 * @returns {HTMLButtonElement}
 */
function buildRatingButton (element, rating) {
  const [className, icon, labelKey] = rating === 'up' ? ['reply-like', THUMB_UP_ICON, 'action.like'] : ['reply-dislike', THUMB_DOWN_ICON, 'action.dislike'];
  const button = buildActionButton(`reply-action reply-icon reply-rate ${className}`, icon, { rating });
  button.title = t(labelKey);
  button.setAttribute('aria-label', t(labelKey));
  button.setAttribute('aria-pressed', String(replyRecords.get(element)?.feedback === rating));
  button.addEventListener('click', () => rateReply(element, button.getAttribute('aria-pressed') === 'true' ? null : rating));

  return button;
}

/**
 * Store a reply's rating on its message and press the matching button.
 * @param {HTMLElement} element
 * @param {'up' | 'down' | null} rating
 * @returns {Promise<void>}
 */
async function rateReply (element, rating) {
  for (const button of element.querySelectorAll('.reply-rate')) {
    button.setAttribute('aria-pressed', String(button.dataset.rating === rating));
  }
  const record = replyRecords.get(element);
  const conversation = state.conversation;
  if (!record || !conversation || state.readOnly) {
    return;
  }
  const updateRecord = (field, value, afterUndo) => saveChange(conversation, () => (conversation.messages.includes(record) ? setField(record, field, value) : null), afterUndo);
  let openedForm = null;
  if (rating) {
    openFeedbackForm(element, rating, {
      task: record.task ?? 'chat',
      reply: record.text,
      onNote: (note) => updateRecord('feedbackNote', note),
    });
    openedForm = element.querySelector('.feedback-form');
  } else {
    closeFeedbackForm(element);
  }
  await updateRecord('feedback', rating ?? undefined, () => {
    for (const button of element.querySelectorAll('.reply-rate')) {
      button.setAttribute('aria-pressed', String(button.dataset.rating === record.feedback));
    }
    if (openedForm && record.feedback !== rating && element.querySelector('.feedback-form') === openedForm) {
      closeFeedbackForm(element);
    }
  });
}

/**
 * Render a finished assistant reply with its toolbar and, for the latest reply, follow-up suggestions.
 * @param {HTMLElement} element
 * @param {string} markdown
 * @param {{ providerLabel?: string, suggestions?: Array<string>, usage?: { input: number, output: number } | null, costNote?: string }} options
 */
export function addReplyActions (element, markdown, { providerLabel = '', suggestions = [], usage = null, costNote = '' } = {}) {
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
  const tableButtons = tablesToTsv(markdown) ? [buildTableCopyButton(buildActionButton, replyText)] : [];
  actions.append(buildRatingButton(element, 'up'), buildRatingButton(element, 'down'), copyButton, buildImageCopyButton(buildActionButton, element), ...tableButtons, shareButton, ...state.QUICK_ACTIONS.map((action) => buildActionButton('reply-action quick-action', t(`action.${action}`), { prompt: t(`action.${action}Prompt`) })));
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
  applyReadOnly();
}

/**
 * Toggle the busy state of every control.
 * @param {boolean} busy
 */
export function setBusy (busy) {
  document.body.classList.toggle('busy', busy);
  document.getElementById('history-back').title = busy ? t('history.backBusy') : t('history.back');
  for (const element of thread.querySelectorAll('.message.user.is-pending')) {
    element.classList.remove('is-pending');
  }
  if (busy) {
    [...thread.querySelectorAll('.message.user')].at(-1)?.classList.add('is-pending');
  }
  const locked = isOnboardingLocked();
  for (const button of presetNav.querySelectorAll('.preset, .preset-run')) {
    button.disabled = busy || locked;
  }
  renderContext();
  if (!busy) {
    flushClaims();
  }
}

/**
 * Say under the question that the user stopped it, or sent another one first.
 * @param {AbortSignal} signal
 */
export function noteStopped (signal) {
  appendMessage('meta', t(signal.reason?.steer ? 'chat.steered' : 'chat.stopped'));
}

/**
 * Record a message on the given conversation, persist it, and say whether a full storage refused it.
 * @param {'user' | 'assistant' | 'meta'} role
 * @param {string} text
 * @param {{ provider?: string, suggestions?: Array<string> }} extra
 * @param {import('./history-store.js').Conversation | null} [conversation]
 * @returns {Promise<{ message: { role: string, text: string } | null, keptOnScreen: boolean }>} keptOnScreen is true when the refusal shows its error and leaves the thread in place
 */
export async function saveMessage (role, text, extra = {}, conversation = state.conversation, { session = null } = {}) {
  if (!conversation) {
    return { message: null, keptOnScreen: false };
  }
  const message = { id: crypto.randomUUID(), role, text, ...(role === 'user' ? { sentAt: Date.now() } : {}), ...extra };
  conversation.messages.push(message);
  const pushedAt = countChange();
  const changes = [...Object.entries(session ?? {}).map(([provider, id]) => setField(conversation.sessions, provider, id)), touchConversation(conversation)];
  const rollBack = () => {
    const index = conversation.messages.lastIndexOf(message);
    if (index !== -1) {
      conversation.messages.splice(index, 1);
    }
    undoInPendingSaves(conversation, pushedAt, ({ copy, twinOf }) => {
      const at = copy.messages.indexOf(twinOf(message));
      if (at !== -1) {
        copy.messages.splice(at, 1);
      }
    });
    for (const undo of changes) {
      undo();
    }
  };
  let result;
  try {
    result = await saveConversation(conversation);
  } catch (error) {
    rollBack();
    throw error;
  }
  if (result.ok) {
    for (const change of changes) {
      change.settle();
    }

    return { message, keptOnScreen: false };
  }
  rollBack();
  let keptOnScreen = false;
  if (result.reason === 'deleted' && state.conversation === conversation) {
    leaveDeletedChat();
  } else if (result.reason === 'stale') {
    noteConflict(conversation);
  } else if (result.reason === 'full' && state.conversation === conversation) {
    appendMessage('error', t('history.full'));
    keptOnScreen = true;
  }

  return { message: null, keptOnScreen };
}

/**
 * Record a message on the given conversation and persist it.
 * @param {'user' | 'assistant' | 'meta'} role
 * @param {string} text
 * @param {{ provider?: string, suggestions?: Array<string> }} extra
 * @param {import('./history-store.js').Conversation | null} [conversation]
 * @returns {Promise<{ role: string, text: string } | null>}
 */
export async function recordMessage (role, text, extra = {}, conversation = state.conversation, options = {}) {
  return (await saveMessage(role, text, extra, conversation, options)).message;
}

/**
 * Return the stored user and assistant turns, minus the turn being sent now.
 * @param {import('./history-store.js').Conversation | null} [conversation]
 * @returns {Array<{ role: string, text: string }>}
 */
export function priorTranscript (conversation = state.conversation) {
  const turns = (conversation?.messages ?? [])
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => (message.contextText ? { ...message, text: `${message.contextText}\n\n${message.text}` } : message));

  return turns.at(-1)?.role === 'user' ? turns.slice(0, -1) : turns;
}
