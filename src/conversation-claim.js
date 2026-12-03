const releasers = new Map();
const ended = new Map();
const requests = new Map();
const wantedHandlers = new Set();
const GRACE_MS = 500;
const ASK_AGAIN_MS = 500;
const channel = globalThis.BroadcastChannel ? new BroadcastChannel('margin:claims') : null;

channel?.addEventListener('message', ({ data }) => {
  if (data?.type === 'claim-wanted') {
    for (const handler of wantedHandlers) {
      handler(data.id, data.surface);
    }
  }
});

/**
 * Tell whether this panel holds the write claim of a conversation.
 * @param {string} id
 * @returns {boolean}
 */
export function holdsClaim (id) {
  return releasers.has(id);
}

/**
 * Tell whether this panel may save the conversation, which holds when it owns the claim or the browser has no locks.
 * @param {string} id
 * @returns {boolean}
 */
export function mayWrite (id) {
  return releasers.has(id) || !globalThis.navigator?.locks?.request;
}

/**
 * Hold the lock of a conversation until it is released or this panel closes.
 * @param {string} id
 * @param {LockOptions} options
 * @returns {Promise<boolean>} whether the lock was granted
 */
function holdLock (id, options) {
  if (!globalThis.navigator?.locks?.request) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const done = navigator.locks.request(`margin:claim:${id}`, options, async (lock) => {
      if (!lock) {
        resolve(false);

        return;
      }
      ended.set(id, done.then(() => {}, () => {}));
      await new Promise((release) => {
        releasers.set(id, release);
        resolve(true);
      });
    });
    done.catch(() => resolve(false));
  });
}

/**
 * Wait until this panel's own lock on a conversation is really gone, since releasing is asynchronous.
 * @param {string} id
 * @returns {Promise<void>}
 */
async function lockGone (id) {
  await ended.get(id);
}

/**
 * Ask for the lock of a conversation unless this panel already holds or awaits it, so no panel ever queues behind its own request.
 * @param {string} id
 * @param {boolean} bounded whether the request gives up after the grace period
 * @returns {Promise<boolean>}
 */
function requestLock (id, bounded) {
  if (releasers.has(id)) {
    return Promise.resolve(true);
  }
  if (!requests.has(id)) {
    const options = bounded ? { signal: AbortSignal.timeout(GRACE_MS) } : {};
    const promise = lockGone(id).then(() => holdLock(id, options)).finally(() => requests.delete(id));
    requests.set(id, { promise, bounded });
  }

  return requests.get(id).promise;
}

/**
 * Claim a conversation when no other panel holds it, waiting briefly for a panel that is closing or, given a surface, for a panel of that page tab to hand it over.
 * @param {string} id
 * @param {number} [surface] the page tab this panel belongs to
 * @returns {Promise<boolean>}
 */
export async function tryClaim (id, surface) {
  if (releasers.has(id)) {
    return true;
  }
  if (surface !== undefined && !requests.has(id)) {
    channel?.postMessage({ type: 'claim-wanted', id, surface });
  }
  const pending = requests.get(id);
  if (pending && !pending.bounded) {
    return Promise.race([pending.promise, new Promise((resolve) => setTimeout(resolve, GRACE_MS, false))]);
  }

  return requestLock(id, true);
}

/**
 * Ask the holder to let go, repeating the ask for a panel that took the lock meanwhile, until the claim is this panel's.
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function takeClaim (id) {
  if (releasers.has(id)) {
    return true;
  }
  const ask = () => channel?.postMessage({ type: 'claim-wanted', id });
  ask();
  const timer = setInterval(ask, ASK_AGAIN_MS);
  try {
    const bounded = requests.get(id);
    if (bounded?.bounded) {
      await bounded.promise;
    }

    return await requestLock(id, false);
  } finally {
    clearInterval(timer);
  }
}

/**
 * Give up the claim of a conversation.
 * @param {string} id
 */
export function releaseClaim (id) {
  const release = releasers.get(id);
  releasers.delete(id);
  release?.();
}

/**
 * Call a handler when another panel asks for a conversation.
 * @param {(id: string, surface?: number) => void} handler
 */
export function onClaimWanted (handler) {
  wantedHandlers.add(handler);
}
