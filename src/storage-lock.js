const queues = new Map();

/**
 * Serialize async read-modify-write work for one storage key across panels and within one context.
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export function withStorageLock (key, work) {
  if (globalThis.navigator?.locks?.request) {
    return navigator.locks.request(`margin:${key}`, work);
  }
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  queues.set(key, next);

  return next.finally(() => {
    if (queues.get(key) === next) {
      queues.delete(key);
    }
  });
}
