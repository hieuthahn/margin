const PENDING_OPEN_MS = 3000;
const DOUBLE_CLICK_MS = 500;

const OWN_CLOSES_KEY = 'sidePanelOwnCloses';
let ownClosesSaved = Promise.resolve(false);
let openSequence = 0;
const lastOpen = new Map();

/** @type {Map<string, { port: chrome.runtime.Port, embedded: boolean, visible: boolean, tab: number | null }>} */
export const openPanels = new Map();


/** @type {Map<string, { at: number, shown: boolean, close: boolean, timer?: ReturnType<typeof setTimeout> }>} */
const pendingOpens = new Map();

/**
 * Name a side panel in the registry: a panel bound to a tab by its tab, any other by its window.
 * @param {number} windowId
 * @param {number | null | undefined} tabId
 * @returns {string}
 */
export function panelKey (windowId, tabId) {
  return Number.isInteger(tabId) ? `tab:${tabId}` : `window:${windowId}`;
}

/**
 * Find the panel registered under a key unless it is hidden; Ardia only hides a side panel that closes itself, so a hidden one counts as closed.
 * @param {string} key
 * @returns {{ port: chrome.runtime.Port, embedded: boolean, visible: boolean, tab: number | null } | undefined}
 */
export function shownPanel (key) {
  const registered = openPanels.get(key);

  return registered?.embedded === false && !registered.visible ? undefined : registered;
}

/**
 * Add a tab to, or take it from, the tabs whose side panel the extension itself closed; session storage keeps them across worker restarts.
 * @param {number} tabId
 * @param {boolean} marked
 * @returns {Promise<boolean>} whether the tab was marked before
 */
function markOwnClose (tabId, marked) {
  ownClosesSaved = ownClosesSaved.then(async () => {
    const { [OWN_CLOSES_KEY]: tabIds = [] } = await chrome.storage.session.get(OWN_CLOSES_KEY);
    const was = tabIds.includes(tabId);
    if (was !== marked) {
      await chrome.storage.session.set({ [OWN_CLOSES_KEY]: marked ? [...tabIds, tabId] : tabIds.filter((id) => id !== tabId) });
    }

    return was;
  }).catch(() => false);

  return ownClosesSaved;
}

/**
 * Mark a tab's side panel as closing by the extension's own doing, so its close does not close the other tabs' panels.
 * The browser reports the close of a background tab's panel only once that tab comes to the front, so the mark has no time limit.
 * @param {number} tabId
 * @returns {Promise<boolean>}
 */
export function expectSidePanelClose (tabId) {
  return markOwnClose(tabId, true);
}

async function closeSibling (tabId, windowId, sequence) {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  const reopened = () => lastOpen.get(tabId) > sequence;
  if (tab?.windowId !== windowId || reopened()) {
    return;
  }
  const marked = await expectSidePanelClose(tabId);
  const closed = !reopened() && await chrome.sidePanel.close({ tabId }).then(() => true, () => false);
  if (!closed && !marked) {
    await markOwnClose(tabId, false);
  }
}

async function closeOtherSidePanels (source, sequence) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }).catch(() => []);
  const tabs = new Set();
  for (const { documentUrl } of contexts) {
    const tab = documentUrl && new URL(documentUrl).searchParams.get('tab');
    if (tab) {
      tabs.add(Number(tab));
    }
  }
  for (const open of openPanels.values()) {
    if (!open.embedded) {
      tabs.add(open.tab);
    }
  }
  tabs.delete(source.id);
  await Promise.all([...tabs].filter(Number.isInteger).map((id) => closeSibling(id, source.windowId, sequence)));
}

export async function closeSidePanelEverywhere (tabId) {
  const sequence = openSequence;
  const source = await chrome.tabs.get(tabId).catch(() => undefined);
  if (source) {
    await expectSidePanelClose(tabId);
    await closeOtherSidePanels(source, sequence);
  }
}

/**
 * Tell whether a tab's side panel is registered, opening, still loading, which the browser lists before it registers, or gone.
 * @param {string} key
 * @param {number} tabId
 * @returns {Promise<'registered' | 'opening' | 'loading' | 'gone'>}
 */
export async function sidePanelStatus (key, tabId) {
  const contexts = await chrome.runtime.getContexts?.({ contextTypes: ['SIDE_PANEL'] }).catch(() => undefined);
  const listed = contexts?.some((context) => new URL(context.documentUrl).searchParams.get('tab') === String(tabId)) ?? false;
  if (openPanels.has(key)) {
    return 'registered';
  }
  if (pendingOpens.has(key)) {
    return 'opening';
  }

  return listed ? 'loading' : 'gone';
}

/**
 * Remember a side panel open until the panel connects, so a click meanwhile closes it instead of opening again.
 * @param {{ windowId: number, id?: number }} tab
 * @param {Promise<void>} opening
 * @returns {Promise<void>} rejects when the browser refused the open, unless a later click already cancelled it
 */
export function trackOpen (tab, opening) {
  const key = panelKey(tab.windowId, tab.id);
  lastOpen.set(tab.id, ++openSequence);
  clearTimeout(pendingOpens.get(key)?.timer);
  const entry = { at: Date.now(), shown: false, close: false };
  entry.timer = setTimeout(() => dropPending(key, entry), PENDING_OPEN_MS);
  pendingOpens.set(key, entry);

  return opening.then(() => {
    entry.shown = true;
  }, (error) => {
    dropPending(key, entry);
    if (!entry.close) {
      throw error;
    }
  });
}

/**
 * Forget a pending open, unless a newer open replaced it.
 * @param {string} key
 * @param {object} [entry] the open to forget; any when left out
 * @returns {{ close: boolean } | undefined} the open forgotten
 */
export function dropPending (key, entry = pendingOpens.get(key)) {
  if (entry === undefined || pendingOpens.get(key) !== entry) {
    return undefined;
  }
  clearTimeout(entry.timer);
  pendingOpens.delete(key);

  return entry;
}

/**
 * Take a click during a pending open as the opposite of the one before, the first as a close.
 * @param {string} key
 * @returns {boolean} whether the click belonged to the pending open
 */
export function flipPending (key) {
  const pending = pendingOpens.get(key);
  if (!pending || (!pending.shown && Date.now() - pending.at >= DOUBLE_CLICK_MS)) {
    return false;
  }
  pending.close = !pending.close;

  return true;
}

async function retireTabPanel (tabId, { windowId }) {
  const key = panelKey(windowId, tabId);
  lastOpen.delete(tabId);
  dropPending(key);
  markOwnClose(tabId, false);
  const open = openPanels.get(key);
  if (!chrome.sidePanel || !open || open.embedded) {
    return;
  }
  openPanels.delete(key);
  try {
    await chrome.sidePanel.close({ tabId });
  } catch {
    // Ardia can keep the panel visible after the browser no longer accepts its tab ID.
    try {
      open.port.postMessage({ type: 'close' });
    } catch {
      // noop
    }
  }
}

export function watchSidePanels (inSidebarMode) {
  chrome.sidePanel?.onClosed.addListener(async ({ windowId, tabId }) => {
    if (!Number.isInteger(tabId)) {
      return;
    }
    const sequence = openSequence;
    const key = panelKey(windowId, tabId);
    if (pendingOpens.get(key)?.shown) {
      dropPending(key);
    }
    if (await markOwnClose(tabId, false) || !inSidebarMode()) {
      return;
    }
    const source = await chrome.tabs.get(tabId).catch(() => undefined);
    if (source?.active && !source.discarded && !source.frozen && source.windowId === windowId) {
      await closeOtherSidePanels(source, sequence);
    }
  });
  chrome.sidePanel?.onOpened.addListener(({ tabId }) => markOwnClose(tabId, false));
  chrome.tabs.onRemoved.addListener(retireTabPanel);
}
