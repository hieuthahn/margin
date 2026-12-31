/**
 * Patch the page's isolated world so the test can count the overlay listeners that are still live.
 * Chrome can still be replacing the frame right after a navigation commits, so a script it turned away goes in again.
 * @param {import('playwright-core').Worker} sw
 * @param {number} tabId
 * @returns {Promise<void>}
 */
export async function watchListeners (sw, tabId) {
  for (let tries = 1; ; tries += 1) {
    try {
      return await patchListeners(sw, tabId);
    } catch (error) {
      if (tries === 20 || !error.message.includes('Frame with ID 0 was removed')) {
        throw error;
      }
    }
  }
}
const patchListeners = (sw, tabId) => sw.evaluate((id) => chrome.scripting.executeScript({
  target: { tabId: id },
  injectImmediately: true,
  func: () => {
    globalThis.live = new Set();
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (this === window || this === document) {
        const entry = { type, lost: () => options?.signal?.aborted };
        globalThis.live.add(entry);
      }

      return add.call(this, type, listener, options);
    };
    const { onChanged } = chrome.storage;
    globalThis.settings = new Set();
    const [follow, unfollow] = [onChanged.addListener.bind(onChanged), onChanged.removeListener.bind(onChanged)];
    onChanged.addListener = (listener) => {
      globalThis.settings.add(listener);
      follow(listener);
    };
    onChanged.removeListener = (listener) => {
      globalThis.settings.delete(listener);
      unfollow(listener);
    };
  },
}), tabId);
/**
 * Count the live overlay listeners per kind.
 * @param {import('playwright-core').Worker} sw
 * @param {number} tabId
 * @returns {Promise<Record<string, number>>}
 */
export const liveListeners = (sw, tabId) => sw.evaluate((id) => chrome.scripting.executeScript({
  target: { tabId: id },
  func: () => ({ resize: [...globalThis.live].filter(({ type, lost }) => type === 'resize' && !lost()).length, pointerup: [...globalThis.live].filter(({ type, lost }) => type === 'pointerup' && !lost()).length, selection: [...globalThis.live].filter(({ type, lost }) => type === 'selectionchange' && !lost()).length, settings: globalThis.settings.size }),
}).then(([{ result }]) => result), tabId);
