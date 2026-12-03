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
