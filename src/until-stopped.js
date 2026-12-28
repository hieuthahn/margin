/**
 * Wait for work, rejecting with the abort reason the moment the user stops the turn.
 * @template T
 * @param {Promise<T>} work
 * @param {AbortSignal} signal
 * @returns {Promise<T>}
 */
export function untilStopped (work, signal) {
  const { promise, reject } = Promise.withResolvers();
  const stop = () => reject(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) {
    stop();
  }

  return Promise.race([work, promise]).finally(() => signal.removeEventListener('abort', stop));
}
