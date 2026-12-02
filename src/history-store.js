import { withStorageLock } from './storage-lock.js';

const STORAGE_KEY = 'conversations';
const MAX_CONVERSATIONS = 300;
const newConversations = new WeakSet();

/**
 * @typedef {object} StoredMessage
 * @property {'user' | 'assistant' | 'meta'} role
 * @property {string} text
 * @property {string} [provider]
 * @property {number} [sentAt]
 * @property {'up' | 'down'} [feedback]
 * @property {string} [feedbackNote]
 * @property {string} [task]
 */

/**
 * @typedef {object} Conversation
 * @property {string} id
 * @property {string} title
 * @property {string} url
 * @property {string} preset
 * @property {Record<string, string>} sessions
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {Array<StoredMessage>} messages
 */

/**
 * Read every stored conversation, newest first.
 * @returns {Promise<Array<Conversation>>}
 */
export async function listConversations () {
  const { [STORAGE_KEY]: conversations = [] } = await chrome.storage.local.get(STORAGE_KEY);

  return [...conversations].sort((left, right) => right.updatedAt - left.updatedAt);
}

/**
 * Insert or replace a conversation, skipping updates to one already deleted unless creation is allowed.
 * @param {Conversation} conversation
 * @param {{ allowCreate?: boolean }} [options]
 * @returns {Promise<boolean>} false when skipped because the conversation was already deleted
 */
export async function saveConversation (conversation, { allowCreate = false } = {}) {
  return withStorageLock(STORAGE_KEY, async () => {
    const stored = await listConversations();
    const exists = stored.some((entry) => entry.id === conversation.id);
    if (!exists && !allowCreate && !newConversations.has(conversation)) {
      return false;
    }
    newConversations.delete(conversation);
    const others = stored.filter((entry) => entry.id !== conversation.id);
    const conversations = [conversation, ...others].slice(0, MAX_CONVERSATIONS);
    await chrome.storage.local.set({ [STORAGE_KEY]: conversations });

    return true;
  });
}

/**
 * Delete one conversation by id.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function removeConversation (id) {
  await withStorageLock(STORAGE_KEY, async () => {
    const conversations = (await listConversations()).filter((stored) => stored.id !== id);
    await chrome.storage.local.set({ [STORAGE_KEY]: conversations });
  });
}

/**
 * Create an empty conversation record.
 * @param {{ title: string, url: string, preset: string }} origin
 * @returns {Conversation}
 */
export function createConversation ({ title, url, preset }) {
  const now = Date.now();
  const conversation = {
    id: crypto.randomUUID(),
    title,
    url,
    preset,
    sessions: {},
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  newConversations.add(conversation);

  return conversation;
}
