import { CHECK_ICON, COPY_ICON, contextItems, EDIT_ICON, itemsOfMessage, messageOfElement, REWIND_ICON, STOP_ICON, thread } from './panel-dom.js';
import { renderContext } from './panel-composer.js';
import { clearQueue, stopAll, submitText } from './panel-session.js';
import { currentLocale, t } from './i18n.js';
import { createComposer } from './composer-editor.js';
import { resetThread } from './panel-history.js';
import { state } from './panel-state.js';
import { countChange, undoInPendingSaves } from './history-store.js';
import { appendMessage, buildActionButton } from './panel-messages.js';
import { beginRewind, discardPersisted, leaveDeletedChat, leaveIfDeleted, persistConversation, setField, touchConversation } from './panel-persist.js';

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
  if (!message || (state.readOnly && ['edit', 'retry'].includes(action))) {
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
    resendWithItemsOf(message, typedText(message));
  }
}

/**
 * Send a message again with the attachments still in memory, noting the images that History kept only as thumbnails.
 * @param {{ text: string }} message
 * @param {string} text
 */
function resendWithItemsOf (message, text) {
  const { kept, lost } = splitLostImages(itemsOfMessage.get(message) ?? []);
  submitText(text, kept);
  noteImagesNotKept(lost);
}

/**
 * Split off the images that History kept only as thumbnails, which no request can send again.
 * @param {Array<import('./context-items.js').ContextItem>} items
 * @returns {{ kept: Array<import('./context-items.js').ContextItem>, lost: Array<import('./context-items.js').ContextItem> }}
 */
function splitLostImages (items) {
  const lost = items.filter((item) => item.kind === 'image' && !item.image);

  return { kept: items.filter((item) => !lost.includes(item)), lost };
}

/**
 * Tell the user which thumbnail-only images were left out.
 * @param {Array<import('./context-items.js').ContextItem>} lost
 */
export function noteImagesNotKept (lost) {
  if (lost.length) {
    appendMessage('meta', t('context.imageNotKept', { name: lost.map((item) => item.name).join(', ') }));
  }
}

let openEdit = null;

/**
 * Take the open inline edit, destroying its editor, and return its text and attachments only while it still sits in the thread of the shown chat.
 * @returns {{ text: string, items: Array<import('./context-items.js').ContextItem> }} empty text when no edit is open or the editor was left behind by a reset
 */
function takeOpenEditDraft () {
  const edit = openEdit;
  openEdit = null;
  if (!edit) {
    return { text: '', items: [] };
  }
  const shown = edit.element.isConnected && state.conversation?.messages.includes(edit.message);
  const draft = { text: shown ? edit.input.value.trim() : '', items: shown ? itemsOfMessage.get(edit.message) ?? [] : [] };
  edit.input.destroy();

  return draft;
}

/**
 * Add text to the main composer after what it already holds.
 * @param {string} text
 */
export function appendToComposer (text) {
  const prompt = state.promptInput;
  prompt.value = prompt.isEmpty ? text : `${prompt.value}\n\n${text}`;
}

/**
 * Move the text and attachments of an open inline edit into the main composer and close the editor, so a reset cannot drop them.
 * @returns {Array<import('./context-items.js').ContextItem>} the thumbnail-only images left out, for noteImagesNotKept after the reset
 */
export function moveEditDraftToComposer () {
  const { text, items } = takeOpenEditDraft();
  if (text) {
    appendToComposer(text);
  }
  const { kept, lost } = splitLostImages(items);
  const missing = kept.filter((item) => !contextItems.includes(item));
  if (missing.length) {
    contextItems.push(...missing);
    renderContext();
  }

  return lost;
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
    openEdit = null;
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
      openEdit = null;
      input.destroy();
      resendWithItemsOf(message, text);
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
  takeOpenEditDraft();
  openEdit = { input, element, message };
  cancel.addEventListener('click', close);
  send.addEventListener('click', submit);
  input.focus();
}

const pendingRewinds = new Set();

/**
 * Insert items right after an anchor in a list, or at its start when there is no anchor.
 * @template T
 * @param {Array<T>} list
 * @param {T | undefined} anchor
 * @param {Array<T>} items
 * @returns {boolean} false when the list no longer holds the anchor
 */
function insertAfter (list, anchor, items) {
  const at = anchor === undefined ? 0 : list.indexOf(anchor) + 1;
  if (anchor !== undefined && at === 0) {
    return false;
  }
  list.splice(at, 0, ...items);

  return true;
}

/**
 * Drop a message and everything after it, stopping a reply in flight.
 * @param {HTMLElement} element
 * @returns {Promise<boolean>} whether the message was dropped
 */
export async function rewindTo (element) {
  const message = messageOfElement.get(element);
  if (!message || !state.conversation || state.readOnly) {
    return false;
  }
  if (state.activeRequest) {
    state.activeRequest.abort();
    await state.pendingTurn;
  }
  const conversation = state.conversation;
  if (!conversation || state.readOnly) {
    return false;
  }
  const index = conversation.messages.indexOf(message);
  if (index === -1) {
    return false;
  }

  const keepsReply = conversation.messages.slice(0, index).some((stored) => stored.role === 'assistant');
  const before = conversation.messages[index - 1];
  const anchor = element.previousSibling;
  const detached = [element];
  while (element.nextSibling) {
    detached.push(element.nextSibling);
    element.nextSibling.remove();
  }
  element.remove();
  const removed = conversation.messages.splice(index);
  const removedAt = countChange();
  const changes = [...Object.keys(conversation.sessions).map((provider) => setField(conversation.sessions, provider, undefined)), touchConversation(conversation)];
  const rewind = { removed, detached };
  pendingRewinds.add(rewind);
  const restore = () => {
    pendingRewinds.delete(rewind);
    for (const undo of changes) {
      undo();
    }
    undoInPendingSaves(conversation, removedAt, ({ copy, twinOf, adopt }) => {
      if (before === undefined || copy.messages.includes(twinOf(before))) {
        insertAfter(copy.messages, before && twinOf(before), removed.map(adopt));
      }
    });
    if (insertAfter(conversation.messages, before, removed)) {
      if (state.conversation !== conversation) {
        return;
      }
      if (anchor) {
        anchor.after(...detached);
      } else {
        thread.prepend(...detached);
      }

      return;
    }
    const holder = [...pendingRewinds].find((pending) => pending.removed.includes(before));
    if (holder) {
      insertAfter(holder.removed, before, removed);
      if (!insertAfter(holder.detached, anchor, detached)) {
        holder.detached.push(...detached);
      }
    }
  };
  const endRewind = beginRewind(conversation.id);
  let outcome;
  try {
    outcome = keepsReply ? { saved: await persistConversation(conversation), removed: false, deleted: false } : await discardPersisted(conversation);
  } catch (error) {
    restore();
    throw error;
  } finally {
    endRewind();
  }
  if (!outcome.saved) {
    restore();
    await leaveIfDeleted(conversation);

    return false;
  }
  if (outcome.deleted) {
    restore();
    if (state.conversation === conversation) {
      leaveDeletedChat();
      clearQueue();
    }

    return false;
  }
  pendingRewinds.delete(rewind);
  for (const change of changes) {
    change.settle();
  }
  if (state.conversation !== conversation) {
    return false;
  }
  if (!keepsReply) {
    resetThread();
  }

  return true;
}
