import { withStorageLock } from './storage-lock.js';

const STORAGE_KEY = 'conversations';
const MAX_CONVERSATIONS = 300;
const newConversations = new WeakSet();
const baseSnapshots = new WeakMap();

/**
 * Remember the serialized prefix a conversation instance was last loaded or saved with.
 * @param {Conversation} conversation
 */
export function trackConversation (conversation) {
  baseSnapshots.set(conversation, conversation.messages.map((message) => JSON.stringify(message)));
}

/**
 * Merge local message additions and edits onto the latest stored version of the same conversation.
 * @param {Conversation} existing
 * @param {Conversation} incoming
 * @returns {Conversation}
 */
function mergeConversation (existing, incoming) {
  const merged = [...existing.messages];
  const byId = new Map();
  for (const [index, message] of merged.entries()) {
    if (message.id) {
      byId.set(message.id, index);
    }
  }
  const snapshot = baseSnapshots.get(incoming) ?? [];
  for (const [index, message] of incoming.messages.entries()) {
    const slot = message.id && byId.has(message.id)
      ? byId.get(message.id)
      : !message.id && index < merged.length && !merged[index].id && merged[index].role === message.role ? index : -1;
    if (slot !== -1) {
      if (index >= snapshot.length || JSON.stringify(message) !== snapshot[index]) {
        merged[slot] = message;
      }
    } else if (index >= snapshot.length || message.id) {
      if (message.id) {
        byId.set(message.id, merged.length);
      }
      merged.push(message);
    }
  }

  return {
    ...existing,
    ...incoming,
    sessions: { ...existing.sessions, ...incoming.sessions },
    updatedAt: Math.max(existing.updatedAt, incoming.updatedAt),
    messages: merged,
  };
}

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
  const sorted = [...conversations].sort((left, right) => right.updatedAt - left.updatedAt);
  for (const conversation of sorted) {
    trackConversation(conversation);
  }

  return sorted;
}

/**
 * Insert or replace a conversation, skipping updates to one already deleted unless creation is allowed.
 * @param {Conversation} conversation
 * @param {{ allowCreate?: boolean, replace?: boolean }} [options]
 * @returns {Promise<boolean>} false when skipped because the conversation was already deleted
 */
export async function saveConversation (conversation, { allowCreate = false, replace = false } = {}) {
  return withStorageLock(STORAGE_KEY, async () => {
    const stored = await listConversations();
    const existing = stored.find((entry) => entry.id === conversation.id);
    if (!existing && !allowCreate && !newConversations.has(conversation)) {
      return false;
    }
    const next = existing && !replace ? mergeConversation(existing, conversation) : conversation;
    const others = stored.filter((entry) => entry.id !== conversation.id);
    const conversations = [next, ...others].slice(0, MAX_CONVERSATIONS);
    await chrome.storage.local.set({ [STORAGE_KEY]: conversations });
    newConversations.delete(conversation);
    trackConversation(conversation);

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
