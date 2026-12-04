import { countChange, discardConversation, isDeleted, saveConversation, undoInPendingSaves } from './history-store.js';
import { noteConflict, returnQueueToComposer } from './panel-claim.js';
import { resetThread } from './panel-history.js';
import { returnPendingSubmits } from './panel-session.js';
import { appendToComposer, moveEditDraftToComposer, noteImagesNotKept } from './panel-user-actions.js';
import { openFeedbackNote } from './panel-feedback.js';
import { state } from './panel-state.js';

/**
 * Save a conversation, turning this panel read-only when storage holds a newer version.
 * @param {import('./history-store.js').Conversation} conversation
 * @returns {Promise<boolean>} whether the conversation was saved
 */
export async function persistConversation (conversation) {
  const result = await saveConversation(conversation);
  if (!result.ok && result.reason === 'stale') {
    noteConflict(conversation);
  }

  return result.ok;
}

const rewinding = new Set();

/**
 * Mark a conversation as being rewound by this panel, so a delete event from storage waits for the rewind to decide what it means.
 * @param {string} id
 * @returns {() => void} ends the mark
 */
export function beginRewind (id) {
  rewinding.add(id);

  return () => rewinding.delete(id);
}

/**
 * Tell whether this panel is rewinding the conversation, so the delete events it sees are judged by the rewind.
 * @param {string} id
 * @returns {boolean}
 */
export function isRewinding (id) {
  return rewinding.has(id);
}

/**
 * Delete a conversation from storage, turning this panel read-only when storage holds a newer version.
 * @param {import('./history-store.js').Conversation} conversation
 * @returns {Promise<{ saved: boolean, removed: boolean, deleted: boolean }>} saved when the conversation is gone, removed when this call deleted it, deleted when the lock found a saved conversation already deleted elsewhere
 */
export async function discardPersisted (conversation) {
  const result = await discardConversation(conversation);
  if (!result.ok && result.reason === 'stale') {
    noteConflict(conversation);
  }

  return { saved: result.ok, removed: Boolean(result.ok && result.removed), deleted: Boolean(result.ok && result.deleted) };
}

const unsavedChanges = new WeakMap();

/**
 * Set or delete one field of a record and return the undo of that change alone.
 * The undo does nothing once a later change owns the field, and that change then inherits the value to fall back to.
 * @param {Record<string, unknown>} record
 * @param {string} field
 * @param {unknown} value undefined deletes the field
 * @returns {(() => void) & { settle: () => void }}
 */
export function setField (record, field, value) {
  const fields = unsavedChanges.get(record) ?? new Map();
  unsavedChanges.set(record, fields);
  const queue = fields.get(field) ?? [];
  fields.set(field, queue);
  const change = { had: Object.hasOwn(record, field), before: record[field] };
  queue.push(change);
  if (value === undefined) {
    delete record[field];
  } else {
    record[field] = value;
  }
  change.madeAt = countChange();
  const putBack = (target) => {
    if (!target || target[field] !== value) {
      return;
    }
    if (change.had) {
      target[field] = change.before;
    } else {
      delete target[field];
    }
  };
  const leave = () => queue.splice(queue.indexOf(change), 1);
  const undo = () => {
    const index = queue.indexOf(change);
    leave();
    const next = queue[index];
    undoInPendingSaves(record, change.madeAt, ({ twinOf }) => putBack(twinOf(record)), next?.madeAt);
    if (next) {
      Object.assign(next, { had: change.had, before: change.before });
    } else {
      putBack(record);
    }
  };
  undo.settle = leave;

  return undo;
}

/**
 * Move a conversation's updatedAt past its last value and return the undo of that move alone.
 * @param {import('./history-store.js').Conversation} conversation
 * @returns {(() => void) & { settle: () => void }}
 */
export function touchConversation (conversation) {
  return setField(conversation, 'updatedAt', Math.max(Date.now(), (conversation.updatedAt ?? 0) + 1));
}

/**
 * Apply one change to a conversation and save it, undoing only that change when the save fails or is refused.
 * @param {import('./history-store.js').Conversation} conversation
 * @param {() => (() => void) | null} change applies the change and returns its undo, or null when there is nothing to change
 * @param {() => void} [afterUndo] puts the screen back after an undo
 * @returns {Promise<boolean>} whether the change was saved
 */
export async function saveChange (conversation, change, afterUndo = () => {}) {
  const undo = change();
  if (!undo) {
    return false;
  }
  const untouch = touchConversation(conversation);
  const rollBack = () => {
    undo();
    untouch();
    afterUndo();
  };
  let saved;
  try {
    saved = await persistConversation(conversation);
  } catch (error) {
    rollBack();
    throw error;
  }
  if (saved) {
    undo.settle?.();
    untouch.settle();
  } else {
    rollBack();
  }

  return saved;
}

/**
 * Leave the shown chat because storage no longer holds it, moving unsent text into the composer before the reset clears the thread.
 */
export function leaveDeletedChat () {
  const lostImages = moveEditDraftToComposer();
  returnQueueToComposer();
  returnPendingSubmits();
  const note = openFeedbackNote();
  if (note) {
    appendToComposer(note);
  }
  resetThread();
  noteImagesNotKept(lostImages);
}

/**
 * Reset the panel when storage no longer holds its conversation, so the thread and the claim go together.
 * @param {import('./history-store.js').Conversation} conversation
 * @returns {Promise<boolean>} whether the panel let go of the conversation
 */
export async function leaveIfDeleted (conversation) {
  if (state.conversation === conversation && await isDeleted(conversation) && state.conversation === conversation) {
    leaveDeletedChat();

    return true;
  }

  return false;
}
