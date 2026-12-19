const PENDING_OPEN_MS = 3000;
const DOUBLE_CLICK_MS = 500;

let openSequence = 0;
let closeSequence = 0;
let epoch = 0;
const lastOpen = new Map();
const recentOpens = new Map();

/** @type {Map<string, { port: chrome.runtime.Port, embedded: boolean, visible: boolean, closed?: boolean, closing?: number, closeAt?: number, tab: number | null, windowId: number }>} */
export const openPanels = new Map();

/** @type {Map<string, { at: number, tabId: number, windowId: number, shown: boolean, close: boolean, sequence: number, documentId?: string, timer?: ReturnType<typeof setTimeout> }>} */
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
 * @returns {{ port: chrome.runtime.Port, embedded: boolean, visible: boolean, closing?: number, closeAt?: number, tab: number | null, windowId: number } | undefined}
 */
export function shownPanel (key) {
  const registered = openPanels.get(key);

  return registered?.embedded === false && !registered.visible ? undefined : registered;
}

async function listedPanels () {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }).catch(() => []);
  const tabs = new Map();
  for (const { documentUrl, documentId } of contexts) {
    const tab = documentUrl && new URL(documentUrl).searchParams.get('tab');
    if (tab && Number.isInteger(Number(tab))) {
      tabs.set(Number(tab), documentId);
    }
  }

  return tabs;
}

/**
 * List the tabs of a window that have a side panel document, registered, still opening, asked to open moments ago, or only listed by the browser.
 * A document closed on request does not count, because Ardia only hides it.
 * @param {number} windowId
 * @returns {Promise<Set<number>>}
 */
export async function windowPanelTabs (windowId) {
  const [listed, tabs] = await Promise.all([listedPanels(), chrome.tabs.query({ windowId }).catch(() => [])]);
  const closed = (tabId) => openPanels.get(panelKey(windowId, tabId))?.closed === true;
  const ids = new Set(tabs.filter((tab) => listed.has(tab.id) && !closed(tab.id)).map((tab) => tab.id));
  for (const open of openPanels.values()) {
    if (!open.embedded && !open.closed && open.windowId === windowId && Number.isInteger(open.tab)) {
      ids.add(open.tab);
    }
  }
  for (const pending of pendingOpens.values()) {
    if (!pending.close && pending.windowId === windowId) {
      ids.add(pending.tabId);
    }
  }
  for (const [tabId, recent] of recentOpens) {
    if (Date.now() - recent.at < PENDING_OPEN_MS && recent.windowId === windowId) {
      ids.add(tabId);
    }
  }

  return ids;
}

/**
 * Count a change to any panel, so a sync that read the panels before it reads them again.
 */
export function touchPanels () {
  epoch += 1;
}

/**
 * Read the count of panel changes so far.
 * @returns {number}
 */
export function panelEpoch () {
  return epoch;
}

function recordOpen (tabId) {
  lastOpen.set(tabId, ++openSequence);
  touchPanels();
}

export function panelRevision (tabId) {
  return lastOpen.get(tabId);
}

export function noteOpen (tabId, windowId) {
  if (Number.isInteger(tabId)) {
    dropPending(panelKey(windowId, tabId));
    recordOpen(tabId);
    recentOpens.set(tabId, { at: Date.now(), windowId });
  }
}

function dismiss (open, confirm) {
  try {
    open.port.postMessage({ type: 'close', confirm });
  } catch {
    // noop
  }
}

/**
 * Close one panel through its own document, since the browser's sidePanel.close closes every tab's panel in Ardia.
 * @param {{ port: chrome.runtime.Port, embedded: boolean, visible: boolean, closing?: number, closeAt?: number, tab: number | null, windowId: number }} open
 * @param {{ announced?: boolean, pending?: { sequence: number } }} [flags] announced when the panel already closes itself
 */
export function closeRegisteredPanel (open, { announced = false, pending } = {}) {
  if (!chrome.sidePanel || open.embedded || !Number.isInteger(open.tab)) {
    if (!announced) {
      dismiss(open);
    }

    return;
  }
  open.visible = false;
  open.closing = undefined;
  open.closed = true;
  touchPanels();
  recentOpens.delete(open.tab);
  if (announced) {
    return;
  }
  const closing = ++closeSequence;
  open.closing = closing;
  open.closeAt = pending?.sequence ?? openSequence;
  dismiss(open, closing);
}

export function confirmPanelClose (open, closing, visible = true) {
  const key = panelKey(open.windowId, open.tab);
  if (openPanels.get(key) !== open || open.closing !== closing) {
    return;
  }
  open.closing = undefined;
  touchPanels();
  if (lastOpen.get(open.tab) > open.closeAt && !pendingOpens.get(key)?.close) {
    if (visible) {
      dropPending(key);
      open.visible = true;
      open.closed = false;
    }
  } else {
    open.visible = false;
    dismiss(open);
  }
}

export function finishOpening (key, open) {
  const pending = dropPending(key);
  if (pending?.close && (!pending.documentId || pending.documentId === open.port.sender?.documentId)) {
    closeRegisteredPanel(open, { pending });
  }
}

export function registerPanel (port, message) {
  const { windowId, tab } = message;
  const key = panelKey(windowId, tab);
  const open = { port, windowId, tab, embedded: message.embedded !== false, visible: message.visible !== false };
  openPanels.set(key, open);
  recentOpens.delete(tab);
  touchPanels();
  if (!open.embedded && chrome.sidePanel && Number.isInteger(tab)) {
    chrome.tabs.get(tab).catch(() => {
      if (openPanels.get(key) === open) {
        openPanels.delete(key);
        dropPending(key);
        dismiss(open);
      }
    });
  }

  return open;
}

/**
 * Tell whether a tab's side panel is registered, opening, still loading, which the browser lists before it registers, or gone.
 * @param {string} key
 * @param {number} tabId
 * @returns {Promise<'registered' | 'opening' | 'loading' | 'gone'>}
 */
export async function sidePanelStatus (key, tabId) {
  const listed = (await listedPanels()).has(tabId);
  if (openPanels.has(key)) {
    return 'registered';
  }
  const pending = pendingOpens.get(key);
  if (pending && !pending.close) {
    return 'opening';
  }

  return listed ? 'loading' : 'gone';
}

async function checkPending (key, entry) {
  entry.timer = undefined;
  if (!entry.close) {
    dropPending(key, entry);
  } else if (entry.shown) {
    const panels = await listedPanels();
    if (!panels.has(entry.tabId) || openPanels.has(key)) {
      dropPending(key, entry);
    } else {
      entry.documentId = panels.get(entry.tabId);
    }
  }
}

/**
 * Remember a side panel open until the panel connects, so a click meanwhile closes it instead of opening again.
 * @param {{ windowId: number, id?: number }} tab
 * @param {Promise<void>} opening
 * @returns {Promise<void>} rejects when the browser refused the open, unless a later click already cancelled it
 */
export function trackOpen (tab, opening) {
  const key = panelKey(tab.windowId, tab.id);
  noteOpen(tab.id, tab.windowId);
  const entry = { at: Date.now(), tabId: tab.id, windowId: tab.windowId, shown: false, close: false, sequence: openSequence };
  entry.timer = setTimeout(() => checkPending(key, entry), PENDING_OPEN_MS);
  pendingOpens.set(key, entry);

  return opening.then(() => {
    entry.shown = true;
    if (entry.close && !entry.timer && pendingOpens.get(key) === entry) {
      entry.timer = setTimeout(() => checkPending(key, entry), PENDING_OPEN_MS);
    }
  }, (error) => {
    if (dropPending(key, entry)) {
      recentOpens.delete(tab.id);
      touchPanels();
    }
    if (!entry.close) {
      throw error;
    }
  });
}

/**
 * Forget a pending open, unless a newer open replaced it.
 * @param {string} key
 * @param {object} [entry] the open to forget; any when left out
 * @returns {{ close: boolean, sequence: number } | undefined} the open forgotten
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
  if (!pending || Date.now() - pending.at >= (pending.shown ? PENDING_OPEN_MS : DOUBLE_CLICK_MS)) {
    return false;
  }
  pending.close = !pending.close;
  if (pending.close) {
    pending.sequence = openSequence;
    recentOpens.delete(pending.tabId);
    touchPanels();
  } else {
    recordOpen(pending.tabId);
    recentOpens.set(pending.tabId, { at: Date.now(), windowId: pending.windowId });
  }

  return true;
}

function retireTabPanel (tabId, { windowId }) {
  const key = panelKey(windowId, tabId);
  lastOpen.delete(tabId);
  recentOpens.delete(tabId);
  touchPanels();
  dropPending(key);
  const open = openPanels.get(key);
  if (!chrome.sidePanel || !open || open.embedded) {
    return;
  }
  openPanels.delete(key);
  dismiss(open);
}

export function watchSidePanels () {
  chrome.sidePanel?.onClosed.addListener(({ windowId, tabId }) => {
    const key = panelKey(windowId, tabId);
    if (Number.isInteger(tabId) && pendingOpens.get(key)?.shown) {
      dropPending(key);
    }
  });
  chrome.sidePanel?.onOpened.addListener(({ windowId, tabId }) => {
    if (Number.isInteger(tabId) && !pendingOpens.has(panelKey(windowId, tabId))) {
      noteOpen(tabId, windowId);
    }
  });
  chrome.tabs.onRemoved.addListener(retireTabPanel);
}
