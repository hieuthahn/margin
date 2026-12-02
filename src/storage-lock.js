import { STORAGE_LOCK_PORT } from './frame-protocol.js';

const queues = new Map();

/**
 * Serialize async work in the current context when no background port is available.
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
function withLocalQueue (key, work) {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  queues.set(key, next);

  return next.finally(() => {
    if (queues.get(key) === next) {
      queues.delete(key);
    }
  });
}

/**
 * Acquire a named mutex from the background service worker so panels in separate storage partitions serialize too.
 * @param {string} key
 * @returns {Promise<chrome.runtime.Port | null>}
 */
function acquireBackgroundLock (key) {
  const connect = () => new Promise((resolve) => {
    let settled = false;
    let port;
    try {
      port = chrome.runtime.connect({ name: STORAGE_LOCK_PORT });
    } catch {
      resolve(null);

      return;
    }
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    port.onMessage.addListener((message) => {
      if (message?.granted) {
        finish(port);
      }
    });
    port.onDisconnect.addListener(() => finish(null));
    try {
      port.postMessage({ key });
    } catch {
      finish(null);
    }
  });

  return connect().then((port) => port ?? connect());
}

/**
 * Serialize async read-modify-write work for one storage key across every panel and window.
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withStorageLock (key, work) {
  if (typeof document === 'undefined' || !globalThis.chrome?.runtime?.connect) {
    return withLocalQueue(key, work);
  }
  const port = await acquireBackgroundLock(key);
  if (!port) {
    return withLocalQueue(key, work);
  }
  try {
    return await work();
  } finally {
    try {
      port.disconnect();
    } catch {
      // noop
    }
  }
}
