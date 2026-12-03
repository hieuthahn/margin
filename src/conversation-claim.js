const releasers = new Map();
const ended = new Map();
const lostListeners = new Map();
const requests = new Map();
const wantedHandlers = new Set();
const GRACE_MS = 500;
export const HANDOFF_SAVE_WAIT_MS = 3000;
const ASK_AGAIN_MS = 500;
const panelId = crypto.randomUUID();
const channel = globalThis.BroadcastChannel ? new BroadcastChannel('margin:claims') : null;

channel?.addEventListener('message', ({ data }) => {
  if (data?.type === 'claim-wanted') {
    for (const handler of wantedHandlers) {
      handler(data.id, data.surface, data.from);
    }
  } else if (data?.type === 'claim-pending' && data.to === panelId) {
    requests.get(data.id)?.extend?.(HANDOFF_SAVE_WAIT_MS + GRACE_MS);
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
 * Watch for this panel losing the claim it holds now; `lost` resolves at once when it may not write, never without locks.
 * @param {string} id
 * @returns {{ lost: Promise<void>, stop: () => void }}
 */
export function watchClaimLost (id) {
  if (!mayWrite(id)) {
    return { lost: Promise.resolve(), stop () {} };
  }
  const listeners = lostListeners.get(id);
  if (!listeners) {
    return { lost: new Promise(() => {}), stop () {} };
  }
  let notify = () => {};
  const lost = new Promise((resolve) => {
    notify = resolve;
  });
  listeners.add(notify);

  return { lost, stop: () => listeners.delete(notify) };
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
      const listeners = new Set();
      lostListeners.set(id, listeners);
      ended.set(id, done.then(() => {}, () => {}).then(() => {
        listeners.forEach((notify) => notify());
        if (lostListeners.get(id) === listeners) {
          lostListeners.delete(id);
        }
      }));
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
    const giveUp = new AbortController();
    let timer = null;
    const extend = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => giveUp.abort(), ms);
    };
    if (bounded) {
      extend(GRACE_MS);
    }
    const promise = lockGone(id)
      .then(() => holdLock(id, bounded ? { signal: giveUp.signal } : {}))
      .finally(() => {
        clearTimeout(timer);
        requests.delete(id);
      });
    requests.set(id, { promise, bounded, extend: bounded ? extend : null });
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
    channel?.postMessage({ type: 'claim-wanted', id, surface, from: panelId });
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
 * Tell the panel that asked for a conversation to keep waiting, because this panel hands it over once its pending saves are done.
 * @param {string} id
 * @param {string | null} requester the panel that asked, as the claim-wanted message named it
 */
export function announceHandoffWait (id, requester) {
  if (requester) {
    channel?.postMessage({ type: 'claim-pending', id, to: requester });
  }
}

/**
 * Call a handler when another panel asks for a conversation.
 * @param {(id: string, surface?: number, from?: string) => void} handler
 */
export function onClaimWanted (handler) {
  wantedHandlers.add(handler);
}
