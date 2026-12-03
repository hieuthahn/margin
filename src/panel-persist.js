import { discardConversation, isDeleted, saveConversation } from './history-store.js';
import { leaveConversation, noteConflict } from './panel-claim.js';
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

/**
 * Set or delete one field of a record and return the undo of that change alone.
 * The undo does nothing once the field holds another value, so a later change survives it.
 * @param {Record<string, unknown>} record
 * @param {string} field
 * @param {unknown} value undefined deletes the field
 * @returns {() => void}
 */
export function setField (record, field, value) {
  const had = Object.hasOwn(record, field);
  const before = record[field];
  if (value === undefined) {
    delete record[field];
  } else {
    record[field] = value;
  }

  return () => {
    if (record[field] !== value) {
      return;
    }
    if (had) {
      record[field] = before;
    } else {
      delete record[field];
    }
  };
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
  if (!saved) {
    rollBack();
  }

  return saved;
}

/**
 * Let go of this panel's conversation when storage no longer holds it, so its claim is released.
 * @param {import('./history-store.js').Conversation} conversation
 * @returns {Promise<void>}
 */
export async function leaveIfDeleted (conversation) {
  if (state.conversation === conversation && await isDeleted(conversation) && state.conversation === conversation) {
    abandonConversation(conversation);
  }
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
