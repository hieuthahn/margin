import { withStorageLock } from './storage-lock.js';

const STORAGE_KEY = 'conversations';
const MAX_CONVERSATIONS = 300;
const MAX_COMMIT_RETRIES = 6;
const newConversations = new WeakSet();
const baseVersions = new WeakMap();

/**
 * Build a version tag from a conversation's stored revision, timestamp and message count.
 * @param {Conversation} conversation
 * @returns {string}
 */
function versionTag (conversation) {
  return `${conversation.rev ?? 0}|${conversation.updatedAt}|${conversation.messages.length}`;
}

/**
 * Remember the stored version a conversation instance was last loaded or saved at.
 * @param {Conversation} conversation
 */
export function trackConversation (conversation) {
  baseVersions.set(conversation, versionTag(conversation));
}

/**
 * Overwrite a conversation object in place with the latest version from storage and track its base.
 * @param {Conversation} conversation
 * @param {Conversation} latest
 */
function applyLatest (conversation, latest) {
  const fresh = structuredClone(latest);
  conversation.title = fresh.title;
  conversation.url = fresh.url;
  conversation.preset = fresh.preset;
  conversation.sessions = fresh.sessions ?? {};
  conversation.createdAt = fresh.createdAt;
  conversation.updatedAt = fresh.updatedAt;
  conversation.rev = fresh.rev;
  conversation.messages = fresh.messages;
  trackConversation(conversation);
}

/**
 * @typedef {object} StoredMessage
 * @property {string} [id]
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
 * @property {number} [rev]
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
 * Persist a conversation using optimistic concurrency, rejecting deleted or stale-base saves unless creation is allowed.
 * @param {Conversation} conversation
 * @param {{ allowCreate?: boolean }} [options]
 * @returns {Promise<{ ok: true } | { ok: false, reason: 'deleted' } | { ok: false, reason: 'stale', latest: Conversation }>}
 */
export async function saveConversation (conversation, { allowCreate = false } = {}) {
  return withStorageLock(STORAGE_KEY, async () => {
    const stored = await listConversations();
    const existing = stored.find((entry) => entry.id === conversation.id);
    if (!existing) {
      if (!allowCreate && !newConversations.has(conversation)) {
        return { ok: false, reason: 'deleted' };
      }
    } else if (!allowCreate) {
      const expected = baseVersions.get(conversation);
      if (expected !== undefined && expected !== versionTag(existing)) {
        return { ok: false, reason: 'stale', latest: existing };
      }
    }
    const nextRev = (existing?.rev ?? 0) + 1;
    const next = { ...conversation, rev: nextRev };
    const others = stored.filter((entry) => entry.id !== conversation.id);
    const conversations = [next, ...others].slice(0, MAX_CONVERSATIONS);
    await chrome.storage.local.set({ [STORAGE_KEY]: conversations });
    conversation.rev = nextRev;
    newConversations.delete(conversation);
    trackConversation(conversation);

    return { ok: true };
  });
}

/**
 * Apply a mutation and save it, reloading from storage and re-applying when another panel wrote first.
 * @param {Conversation} conversation
 * @param {(target: Conversation, reloaded: boolean) => boolean | void} apply return false to abort after reload
 * @returns {Promise<{ ok: true, reloaded: boolean } | { ok: false, reason: 'deleted' | 'aborted' }>}
 */
export async function commitConversation (conversation, apply) {
  let reloaded = false;
  for (let attempt = 0; attempt < MAX_COMMIT_RETRIES; attempt += 1) {
    const snapshot = structuredClone(conversation);
    const beforeTag = baseVersions.get(conversation);
    const wasNew = newConversations.has(conversation);
    if (apply(conversation, reloaded) === false) {
      return { ok: false, reason: 'aborted' };
    }
    try {
      const result = await saveConversation(conversation);
      if (result.ok) {
        return { ok: true, reloaded };
      }
      if (result.reason === 'stale') {
        applyLatest(conversation, result.latest);
        reloaded = true;
        continue;
      }
      applyLatest(conversation, snapshot);
      if (beforeTag !== undefined) {
        baseVersions.set(conversation, beforeTag);
      }

      return { ok: false, reason: 'deleted' };
    } catch (error) {
      applyLatest(conversation, snapshot);
      if (beforeTag !== undefined) {
        baseVersions.set(conversation, beforeTag);
      }
      if (wasNew) {
        newConversations.add(conversation);
      }
      throw error;
    }
  }

  return { ok: false, reason: 'aborted' };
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
