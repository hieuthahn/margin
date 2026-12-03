import { discardConversation, isDeleted, saveConversation } from './history-store.js';
import { leaveConversation, noteConflict } from './panel-claim.js';
import { resetThread } from './panel-history.js';
import { appendToComposer, moveEditDraftToComposer } from './panel-user-actions.js';
import { openFeedbackNote } from './panel-feedback.js';
import { rememberConversation } from './panel-session.js';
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

/**
 * Delete a conversation from storage, turning this panel read-only when storage holds a newer version.
 * @param {import('./history-store.js').Conversation} conversation
 * @returns {Promise<boolean>} whether the conversation is gone
 */
export async function discardPersisted (conversation) {
  const result = await discardConversation(conversation);
  if (!result.ok && result.reason === 'stale') {
    noteConflict(conversation);
  }

  return result.ok;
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
  const leave = () => queue.splice(queue.indexOf(change), 1);
  const undo = () => {
    const index = queue.indexOf(change);
    leave();
    const next = queue[index];
    if (next) {
      Object.assign(next, change);
    } else if (record[field] === value) {
      if (change.had) {
        record[field] = change.before;
      } else {
        delete record[field];
      }
    }
  };
  undo.settle = leave;

  return undo;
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
  const previousUpdatedAt = conversation.updatedAt;
  const bumped = Math.max(Date.now(), (previousUpdatedAt ?? 0) + 1);
  conversation.updatedAt = bumped;
  const rollBack = () => {
    undo();
    if (conversation.updatedAt === bumped) {
      conversation.updatedAt = previousUpdatedAt;
    }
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
  } else {
    rollBack();
  }

  return saved;
}

/**
 * Leave the shown chat because storage no longer holds it, moving unsent text into the composer before the reset clears the thread.
 */
export function leaveDeletedChat () {
  moveEditDraftToComposer();
  const note = openFeedbackNote();
  if (note) {
    appendToComposer(note);
  }
  resetThread();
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

/**
 * Release this panel's claim on a conversation that storage no longer holds and show no conversation.
 * @param {import('./history-store.js').Conversation} conversation
 */
export function abandonConversation (conversation) {
  leaveConversation(conversation.id);
  state.conversation = null;
  rememberConversation(null);
}
