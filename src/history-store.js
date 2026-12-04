import { mayWrite, watchClaimLost } from './conversation-claim.js';
import { withStorageLock } from './storage-lock.js';

const STORAGE_KEY = 'conversations';
export const TOMBSTONE_KEY = 'conversationTombstones';
const MAX_CONVERSATIONS = 300;
export const UNDO_WINDOW_MS = 8000;
const newConversations = new WeakSet();
const pendingSaves = new Map();
const latestRequests = new WeakMap();
const pendingCopies = new Set();
let changeCount = 0;

/**
 * Number a save or delete request of a conversation instance, so a later request can tell it is no longer the newest.
 * @param {Conversation} conversation
 * @returns {number}
 */
function requestNumber (conversation) {
  const number = (latestRequests.get(conversation) ?? 0) + 1;
  latestRequests.set(conversation, number);

  return number;
}

/**
 * Number a change made to a live conversation, so a pending save can tell whether its copy holds the change.
 * @returns {number}
 */
export function countChange () {
  changeCount += 1;

  return changeCount;
}

/**
 * @typedef {object} PendingCopy
 * @property {Conversation} copy the snapshot a pending save writes when a later request overtakes it
 * @property {(live: object) => object | undefined} twinOf finds the copy's object for a live conversation, sessions or message object
 * @property {(live: StoredMessage) => StoredMessage} adopt clones a live message into the copy and returns the clone
 */

/**
 * Snapshot a conversation for a save request, keeping which copy object stands for each live one.
 * @param {Conversation} conversation
 * @returns {PendingCopy & { seen: number }}
 */
function copyForSave (conversation) {
  const copy = structuredClone(conversation);
  const twins = new Map([[conversation, copy], [conversation.sessions, copy.sessions]]);
  conversation.messages.forEach((message, index) => twins.set(message, copy.messages[index]));
  const adopt = (live) => {
    if (!twins.has(live)) {
      twins.set(live, structuredClone(live));
    }

    return twins.get(live);
  };

  return { copy, twinOf: (live) => twins.get(live), adopt, seen: changeCount };
}

/**
 * Undo a failed change inside the copy of every pending save that holds it, so no save writes a change its caller rolled back.
 * @param {object} owner the live conversation or record the change belongs to, so copies of other conversations stay untouched
 * @param {number} madeAt the change's number from countChange
 * @param {(pending: PendingCopy) => void} undo
 * @param {number} [ownedFrom] the number of a later change that owns the same value, whose copies keep it
 */
export function undoInPendingSaves (owner, madeAt, undo, ownedFrom = Infinity) {
  for (const pending of pendingCopies) {
    if (pending.twinOf(owner) && pending.seen >= madeAt && pending.seen < ownedFrom) {
      undo(pending);
    }
  }
}

/**
 * Cut a newest-first list to the storage limit, keeping every pinned conversation and the one being written.
 * @param {Array<Conversation>} conversations
 * @param {string} keepId
 * @param {boolean} adding whether the kept conversation is new to storage
 * @returns {Array<Conversation> | null} null when the kept conversation does not fit beside the pinned ones
 */
function capConversations (conversations, keepId, adding) {
  const kept = conversations.find((conversation) => conversation.id === keepId);
  let room = MAX_CONVERSATIONS - conversations.filter((conversation) => conversation.pinned).length - (kept.pinned ? 0 : 1);
  if (room < 0 && (!kept.pinned || adding)) {
    return null;
  }

  return conversations.filter((conversation) => conversation.pinned || conversation.id === keepId || room-- > 0);
}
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
 * @property {boolean} [pinned]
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
 * Persist a conversation, rejecting a save when this panel lost the claim or the conversation was deleted or changed in storage since this copy was loaded.
 * @param {Conversation} conversation
 * @returns {Promise<{ ok: true } | { ok: false, reason: 'deleted' | 'stale' | 'unclaimed' | 'full' }>}
 */
export function saveConversation (conversation) {
  const copy = copyForSave(conversation);
  pendingCopies.add(copy);
  const saving = writeConversation(conversation, copy, requestNumber(conversation)).finally(() => pendingCopies.delete(copy));
  const pending = pendingSaves.get(conversation.id) ?? new Set();
  pendingSaves.set(conversation.id, pending);
  pending.add(saving);
  const forget = () => {
    pending.delete(saving);
    if (pending.size === 0 && pendingSaves.get(conversation.id) === pending) {
      pendingSaves.delete(conversation.id);
    }
  };
  saving.then(forget, forget);

  return saving;
}

/**
 * Tell whether a save of the conversation was requested and has not finished.
 * @param {string} id
 * @returns {boolean}
 */
export function hasPendingSave (id) {
  return pendingSaves.has(id);
}

/**
 * Wait until every save requested so far for the conversation has finished, whatever its result.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function whenSavesSettle (id) {
  await Promise.allSettled([...(pendingSaves.get(id) ?? [])]);
}

/**
 * Run one save inside the storage lock. A save that a later save or delete of the same copy has overtaken writes its request-time snapshot, so it never carries that later change.
 * @param {Conversation} conversation the live copy, which tracks versions and claims
 * @param {{ copy: Conversation }} snapshot the request-time copy, without the changes failed saves rolled back since
 * @param {number} request
 * @returns {Promise<{ ok: true } | { ok: false, reason: 'deleted' | 'stale' | 'unclaimed' | 'full' }>}
 */
async function writeConversation (conversation, snapshot, request) {
  return withStorageLock(STORAGE_KEY, async () => {
    const watch = watchClaimLost(conversation.id);
    const read = await Promise.race([Promise.all([listConversations(), expiredTombstonePatch()]), watch.lost.then(() => null)]).finally(watch.stop);
    if (!read) {
      return { ok: false, reason: 'unclaimed' };
    }
    const [stored, tombstonePatch] = read;
    const existing = stored.find((entry) => entry.id === conversation.id);
    if (!existing && !newConversations.has(conversation)) {
      return { ok: false, reason: 'deleted' };
    }
    const expected = baseVersions.get(conversation);
    if (existing && expected !== undefined && expected !== versionTag(existing)) {
      return { ok: false, reason: 'stale' };
    }
    if (!mayWrite(conversation.id)) {
      return { ok: false, reason: 'unclaimed' };
    }
    const nextRev = (existing?.rev ?? 0) + 1;
    const next = { ...(latestRequests.get(conversation) === request ? conversation : snapshot.copy), rev: nextRev };
    if (existing?.pinned) {
      next.pinned = true;
    } else {
      delete next.pinned;
    }
    const others = stored.filter((entry) => entry.id !== conversation.id);
    const conversations = capConversations([next, ...others], next.id, !existing);
    if (!conversations) {
      return { ok: false, reason: 'full' };
    }
    const written = versionTag(next);
    await chrome.storage.local.set({ [STORAGE_KEY]: conversations, ...tombstonePatch });
    conversation.rev = nextRev;
    newConversations.delete(conversation);
    baseVersions.set(conversation, written);

    return { ok: true };
  });
}

/**
 * @typedef {object} Tombstone
 * @property {string} id
 * @property {string} token
 * @property {number} deletedAt
 * @property {Conversation} conversation
 */

/**
 * Read every recorded tombstone, split into those still inside the Undo window and the expired rest.
 * @returns {Promise<{ live: Array<Tombstone>, recorded: Array<Tombstone> }>}
 */
async function readTombstones () {
  const { [TOMBSTONE_KEY]: recorded = [] } = await chrome.storage.local.get(TOMBSTONE_KEY);
  const now = Date.now();

  return { live: recorded.filter((tombstone) => now - tombstone.deletedAt < UNDO_WINDOW_MS), recorded };
}

/**
 * Build the storage patch that drops expired tombstones, or an empty patch when none expired.
 * @returns {Promise<Record<string, Array<Tombstone>>>}
 */
async function expiredTombstonePatch () {
  const { live, recorded } = await readTombstones();

  return live.length === recorded.length ? {} : { [TOMBSTONE_KEY]: live };
}

/**
 * Tell how long until the oldest of the given live tombstones expires.
 * @param {Array<Tombstone>} live
 * @returns {number | null} milliseconds, or null when none is live
 */
function untilFirstExpiry (live) {
  return live.length > 0 ? Math.min(...live.map((tombstone) => tombstone.deletedAt + UNDO_WINDOW_MS)) - Date.now() : null;
}

/**
 * Drop expired delete tombstones so a deleted chat does not stay in storage until the next write.
 * @returns {Promise<number | null>} milliseconds until the oldest remaining tombstone expires, or null when none remains
 */
export async function pruneExpiredTombstones () {
  return withStorageLock(STORAGE_KEY, async () => {
    const { live, recorded } = await readTombstones();
    if (live.length !== recorded.length) {
      await chrome.storage.local.set({ [TOMBSTONE_KEY]: live });
    }

    return untilFirstExpiry(live);
  });
}

/**
 * Tell how long until the oldest live tombstone expires, without pruning anything.
 * @returns {Promise<number | null>} milliseconds, or null when no tombstone is live
 */
export async function untilTombstoneExpiry () {
  return untilFirstExpiry((await readTombstones()).live);
}

/**
 * Tell whether cutting storage to the cap drops a conversation updated after the given time.
 * @param {Array<Conversation>} before
 * @param {Array<Conversation>} after
 * @param {number} updatedAt
 * @returns {boolean}
 */
function dropsNewer (before, after, updatedAt) {
  const kept = new Set(after.map((conversation) => conversation.id));

  return before.some((conversation) => !kept.has(conversation.id) && conversation.updatedAt > updatedAt);
}

/**
 * Put a deleted conversation back when its tombstone is the latest for the id, still inside the Undo window and the id is absent from storage.
 * It refuses full when the pinned chats leave no room or when it would drop a chat newer than the restored one,
 * keeping the tombstone and its original delete time.
 * @param {string} token the token removeConversation returned
 * @returns {Promise<{ ok: true } | { ok: false, reason: 'unknown' | 'expired' | 'exists' | 'full' }>}
 */
export async function restoreConversation (token) {
  return withStorageLock(STORAGE_KEY, async () => {
    const { live, recorded } = await readTombstones();
    const tombstone = live.find((entry) => entry.token === token);
    if (!tombstone) {
      if (live.length !== recorded.length) {
        await chrome.storage.local.set({ [TOMBSTONE_KEY]: live });
      }

      return { ok: false, reason: recorded.some((entry) => entry.token === token) ? 'expired' : 'unknown' };
    }
    const remaining = live.filter((entry) => entry !== tombstone);
    const stored = await listConversations();
    if (stored.some((entry) => entry.id === tombstone.id)) {
      await chrome.storage.local.set({ [TOMBSTONE_KEY]: remaining });

      return { ok: false, reason: 'exists' };
    }
    const conversations = capConversations([tombstone.conversation, ...stored], tombstone.id, true);
    if (!conversations || dropsNewer(stored, conversations, tombstone.conversation.updatedAt)) {
      return { ok: false, reason: 'full' };
    }
    await chrome.storage.local.set({ [STORAGE_KEY]: conversations, [TOMBSTONE_KEY]: remaining });

    return { ok: true };
  });
}

/**
 * Pin or unpin a stored conversation without touching its revision, so a panel that is writing it keeps its claim and its place in the list.
 * @param {string} id
 * @param {boolean} pinned
 * @returns {Promise<boolean>} whether the conversation still existed
 */
export async function setPinned (id, pinned) {
  return withStorageLock(STORAGE_KEY, async () => {
    const stored = await listConversations();
    const target = stored.find((entry) => entry.id === id);
    if (!target) {
      return false;
    }
    if (pinned) {
      target.pinned = true;
    } else {
      delete target.pinned;
    }
    await chrome.storage.local.set({ [STORAGE_KEY]: stored, ...(await expiredTombstonePatch()) });

    return true;
  });
}

/**
 * Delete one conversation by id and record a tombstone that lets restoreConversation bring it back for a few seconds.
 * @param {string} id
 * @returns {Promise<string | null>} the tombstone token, or null when the conversation was already gone
 */
export async function removeConversation (id) {
  return (await removeStored(id)).token;
}

/**
 * Delete one conversation by id with a tombstone, unless the guard refuses the stored copy.
 * @param {string} id
 * @param {(stored: Conversation) => string | null} [refuse] names the reason to keep the stored copy
 * @returns {Promise<{ token: string | null, reason?: string, missing?: boolean }>} token is null when the conversation was already gone or kept, and missing marks the gone case
 */
async function removeStored (id, refuse = () => null) {
  return withStorageLock(STORAGE_KEY, async () => {
    const all = await listConversations();
    const removed = all.find((stored) => stored.id === id);
    if (!removed) {
      return { token: null, missing: true };
    }
    const token = crypto.randomUUID();
    const kept = (await readTombstones()).live.filter((tombstone) => tombstone.id !== id);
    const reason = refuse(removed);
    if (reason) {
      return { token: null, reason };
    }
    const tombstones = [...kept, { id, token, deletedAt: Date.now(), conversation: removed }];
    await chrome.storage.local.set({ [STORAGE_KEY]: all.filter((stored) => stored.id !== id), [TOMBSTONE_KEY]: tombstones });

    return { token };
  });
}

/**
 * Delete a conversation this panel holds, refusing when it lost the claim or storage holds a newer version than this copy.
 * @param {Conversation} conversation
 * @returns {Promise<{ ok: true, removed: boolean, deleted: boolean } | { ok: false, reason: 'stale' | 'unclaimed' }>} ok also when the conversation was already gone, removed tells whether this call deleted it, and deleted tells that the lock found a saved conversation missing
 */
export async function discardConversation (conversation) {
  requestNumber(conversation);
  const { token, reason, missing } = await removeStored(conversation.id, (stored) => {
    const expected = baseVersions.get(conversation);
    if (expected !== undefined && expected !== versionTag(stored)) {
      return 'stale';
    }

    return mayWrite(conversation.id) ? null : 'unclaimed';
  });

  return reason ? { ok: false, reason } : { ok: true, removed: Boolean(token), deleted: Boolean(missing) && !newConversations.has(conversation) };
}

/**
 * Tell whether storage lost a conversation this panel had saved, such as after a delete from another panel.
 * @param {Conversation} conversation
 * @returns {Promise<boolean>}
 */
export async function isDeleted (conversation) {
  if (newConversations.has(conversation)) {
    return false;
  }

  return !(await listConversations()).some((stored) => stored.id === conversation.id);
}

/**
 * Read the conversation a live delete tombstone holds and when it was deleted.
 * @param {string} token the token removeConversation returned
 * @returns {Promise<{ conversation: Conversation, deletedAt: number } | null>} null when the tombstone is gone
 */
export async function deletedConversation (token) {
  const { live } = await readTombstones();
  const tombstone = live.find((entry) => entry.token === token);

  return tombstone ? { conversation: tombstone.conversation, deletedAt: tombstone.deletedAt } : null;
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
