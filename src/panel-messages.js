import { CHECK_ICON, COPY_ICON, EDIT_ICON, emptyHint, IMAGE_ICON, itemsOfMessage, loadMarkdown, MARKDOWN_HINT, messageOfElement, presetNav, replyRecords, REWIND_ICON, SHARE_ICON, SPARKLE_ICON, STOP_ICON, TABLE_ICON, THUMB_DOWN_ICON, THUMB_UP_ICON, thread } from './panel-dom.js';
import { followBottom, isOnboardingLocked, rememberConversation, stopAll, submitText, syncOnboardingLock, updateSendState } from './panel-session.js';
import { currentLocale, t } from './i18n.js';
import { tablesToTsv } from './table-export.js';
import { compactCount } from './panel-bar.js';
import { buildDesignMdCard, extractDesignMd, withoutDownloadAsks } from './design-md.js';
import { createComposer } from './composer-editor.js';
import { removeConversation, saveConversation } from './history-store.js';
import { resetThread } from './panel-history.js';
import { state } from './panel-state.js';
import { replyToPng } from './reply-image.js';
import { closeFeedbackForm, openFeedbackForm } from './panel-feedback.js';

/**
 * Append a message element to the thread and return it.
 * @param {'user' | 'assistant' | 'meta' | 'error'} role
 * @param {string} text
 * @param {{ animate?: boolean }} options
 * @returns {HTMLElement}
 */
export function appendMessage (role, text = '', { animate = true } = {}) {
  emptyHint.hidden = true;
  syncOnboardingLock();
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
export async function renderUserMarkdown (element, text) {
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
 * Open the system share sheet for a reply, or save it as a Markdown file where sharing is unavailable.
 * @param {HTMLButtonElement} button
 * @param {string} markdown
 * @returns {Promise<void>}
 */
export async function shareReply (button, markdown) {
  const title = state.conversation?.title || 'Margin';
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
export function saveMarkdown (title, markdown) {
  downloadBlob(title, 'md', new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
}

/**
 * Download a blob as a file named after a title.
 * @param {string} title
 * @param {string} extension
 * @param {Blob} blob
 */
export function downloadBlob (title, extension, blob) {
  const name = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'margin';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Build the button that copies a reply's tables as tab-separated rows, which paste into a spreadsheet as cells.
 * @param {() => string} replyText
 * @returns {HTMLButtonElement}
 */
export function buildTableCopyButton (replyText) {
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
 * Show a done state on a reply button for a moment, then put its icon and name back.
 * @param {HTMLButtonElement} button
 * @param {string} icon
 * @param {string} labelKey
 * @param {string} doneKey
 */
function flashDone (button, icon, labelKey, doneKey) {
  button.innerHTML = CHECK_ICON;
  button.title = t(doneKey);
  setTimeout(() => {
    button.innerHTML = icon;
    button.title = t(labelKey);
  }, 1500);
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
  if (!record || !state.conversation) {
    return;
  }
  if (rating) {
    record.feedback = rating;
    openFeedbackForm(element, rating, {
      task: record.task ?? 'chat',
      reply: record.text,
      onNote: (note) => {
        record.feedbackNote = note;
        saveConversation(state.conversation);
      },
    });
  } else {
    delete record.feedback;
    closeFeedbackForm(element);
  }
  await saveConversation(state.conversation);
}

/**
 * Build the button that copies a reply as a PNG, saving the file where the clipboard refuses images.
 * @param {HTMLElement} element
 * @returns {HTMLButtonElement}
 */
function buildImageCopyButton (element) {
  const button = buildActionButton('reply-action reply-icon reply-image', IMAGE_ICON);
  button.title = t('action.copyImage');
  button.addEventListener('click', async () => {
    const png = replyToPng(element);
    png.catch(() => {});
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      flashDone(button, IMAGE_ICON, 'action.copyImage', 'action.copiedImage');
    } catch {
      try {
        downloadBlob(state.conversation?.title || 'margin', 'png', await png);
        flashDone(button, IMAGE_ICON, 'action.copyImage', 'action.savedImage');
      } catch {
        button.title = t('action.imageFailed');
      }
    }
  });

  return button;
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
  const tableButtons = tablesToTsv(markdown) ? [buildTableCopyButton(replyText)] : [];
  actions.append(buildRatingButton(element, 'up'), buildRatingButton(element, 'down'), copyButton, buildImageCopyButton(element), ...tableButtons, shareButton, ...state.QUICK_ACTIONS.map((action) => buildActionButton('reply-action quick-action', t(`action.${action}`), { prompt: t(`action.${action}Prompt`) })));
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
export function attachUserActions (element, message) {
  messageOfElement.set(element, message);
  const bar = document.createElement('div');
  bar.className = 'user-actions';
  if (message.sentAt) {
    const time = document.createElement('time');
    time.className = 'user-time';
    time.dateTime = new Date(message.sentAt).toISOString();
    time.textContent = new Date(message.sentAt).toLocaleTimeString(currentLocale(), { hour: 'numeric', minute: '2-digit' });
    bar.append(time);
  }
  const buttons = [
    ...(typedText(message) === null ? [] : [['retry', REWIND_ICON, t('action.resend')], ['edit', EDIT_ICON, t('action.rewind')]]),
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
 * Return what the user would type to send a message again: a preset becomes its slash command and note.
 * @param {{ text: string, preset?: string }} message
 * @returns {string | null} null when the preset's skill no longer exists
 */
export function typedText (message) {
  if (!message.preset) {
    return message.text;
  }
  const skill = state.skills.find((item) => item.id === message.preset && item.enabled);
  const note = message.text.split('\n').slice(1).join('\n').trim();

  return skill ? `/${skill.slash}${note ? ` ${note}` : ''}` : null;
}

/**
 * Run a button from a sent message's toolbar: resend, edit, copy or stop its reply.
 * @param {HTMLButtonElement} button
 * @returns {Promise<void>}
 */
export async function runUserAction (button) {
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
    submitText(typedText(message), itemsOfMessage.get(message) ?? []);
  }
}

/**
 * Turn a sent message into an editor where it sits; sending drops it and what follows, then asks again with the new text.
 * @param {HTMLElement} element
 * @param {{ text: string, preset?: string }} message
 */
export function editInPlace (element, message) {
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
  input.value = typedText(message);
  cancel.addEventListener('click', close);
  send.addEventListener('click', submit);
  input.focus();
}

/**
 * Drop a message and everything after it, stopping a reply in flight.
 * @param {HTMLElement} element
 * @returns {Promise<boolean>} whether the message was dropped
 */
export async function rewindTo (element) {
  const message = messageOfElement.get(element);
  if (!message || !state.conversation) {
    return false;
  }
  if (state.activeRequest) {
    state.activeRequest.abort();
    await state.pendingTurn;
  }
  const index = state.conversation.messages.indexOf(message);
  if (index === -1) {
    return false;
  }

  state.conversation.messages = state.conversation.messages.slice(0, index);
  state.conversation.sessions = {};
  while (element.nextSibling) {
    element.nextSibling.remove();
  }
  element.remove();
  if (state.conversation.messages.some((stored) => stored.role === 'assistant')) {
    state.conversation.updatedAt = Date.now();
    await saveConversation(state.conversation, { replace: true });
  } else {
    await removeConversation(state.conversation.id);
    resetThread();
  }

  return true;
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
  updateSendState();
}

/**
 * Record a message on the given conversation and persist it.
 * @param {'user' | 'assistant' | 'meta'} role
 * @param {string} text
 * @param {{ provider?: string, suggestions?: Array<string> }} extra
 * @param {import('./history-store.js').Conversation | null} [conversation]
 * @returns {Promise<{ role: string, text: string } | null>}
 */
export async function recordMessage (role, text, extra = {}, conversation = state.conversation) {
  if (!conversation) {
    return null;
  }
  const message = { id: crypto.randomUUID(), role, text, ...(role === 'user' ? { sentAt: Date.now() } : {}), ...extra };
  conversation.messages.push(message);
  conversation.updatedAt = Date.now();
  try {
    if (!await saveConversation(conversation)) {
      conversation.messages.pop();
      if (state.conversation === conversation) {
        state.conversation = null;
        rememberConversation(null);
      }

      return null;
    }
  } catch (error) {
    conversation.messages.pop();
    throw error;
  }

  return message;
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
