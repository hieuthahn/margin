import { discardConversation, saveConversation } from './history-store.js';
import { noteConflict } from './panel-claim.js';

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
