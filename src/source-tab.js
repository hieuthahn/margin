const source = new URLSearchParams(location.search).get('source');

export const sourceTabId = source && Number.isInteger(Number(source)) ? Number(source) : null;

/**
 * Return the tab the panel is about: the tab it was opened from, else the active tab of its window.
 * @returns {Promise<chrome.tabs.Tab | undefined>}
 */
export async function queryPageTab () {
  if (sourceTabId !== null) {
    return await chrome.tabs.get(sourceTabId).catch(() => undefined);
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  return tab;
}

/**
 * List the tabs of this window, leaving out the panel's own tab when it lives in one.
 * @returns {Promise<Array<chrome.tabs.Tab>>}
 */
export async function queryWindowTabs () {
  const all = await chrome.tabs.query({ currentWindow: true });
  if (sourceTabId === null) {
    return all;
  }
  const own = await chrome.tabs.getCurrent();

  return all.filter((tab) => tab.id !== own?.id);
}
