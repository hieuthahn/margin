const PENDING_OPEN_MS = 3000;
const DOUBLE_CLICK_MS = 500;

const OWN_CLOSES_KEY = 'sidePanelOwnCloses';
let ownClosesSaved = Promise.resolve(false);
let openSequence = 0;
let closeSequence = 0;
const lastOpen = new Map();
const windowOpens = new Map();

/** @type {Map<string, { port: chrome.runtime.Port, embedded: boolean, visible: boolean, closing?: number, closeAt?: number, tab: number | null, windowId: number }>} */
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
  const reopened = () => windowOpens.get(windowId) > sequence || lastOpen.get(tabId) > sequence;
  if (tab?.windowId !== windowId || reopened()) {
    return;
  }
  const marked = await expectSidePanelClose(tabId);
  const closed = !reopened() && await chrome.sidePanel.close({ tabId }).then(() => true, () => false);
  if (!closed && !marked) {
    await markOwnClose(tabId, false);
  }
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

async function closeOtherSidePanels (source, sequence) {
  if (windowOpens.get(source.windowId) > sequence) {
    return;
  }
  const tabs = new Set((await listedPanels()).keys());
  for (const open of openPanels.values()) {
    if (!open.embedded && Number.isInteger(open.tab)) {
      tabs.add(open.tab);
    }
  }
  tabs.delete(source.id);
  await Promise.all([...tabs].map((id) => closeSibling(id, source.windowId, sequence)));
}

export async function closeSidePanelEverywhere (tabId, { sequence = openSequence, sidebar = true, windowId } = {}) {
  const marking = expectSidePanelClose(tabId);
  const source = await chrome.tabs.get(tabId).catch(() => undefined);
  await marking;
  if ((source || Number.isInteger(windowId)) && await sidebar) {
    await closeOtherSidePanels(source ?? { id: tabId, windowId }, sequence);
  }
}

function recordOpen (tabId, windowId) {
  lastOpen.set(tabId, ++openSequence);
  if (Number.isInteger(windowId)) {
    windowOpens.set(windowId, openSequence);
  }
}

export function panelRevision (tabId) {
  return lastOpen.get(tabId);
}

export function noteOpen (tabId, windowId) {
  if (Number.isInteger(tabId)) {
    dropPending(panelKey(windowId, tabId));
    recordOpen(tabId, windowId);
  }
}

function dismiss (open, confirm) {
  try {
    open.port.postMessage({ type: 'close', confirm });
  } catch {
    // noop
  }
}

export function closeRegisteredPanel (open, inSidebarMode, { announced = false, pending } = {}) {
  const sequence = pending?.sequence ?? openSequence;
  if (!chrome.sidePanel || open.embedded || !Number.isInteger(open.tab)) {
    if (!announced) {
      dismiss(open);
    }

    return;
  }
  const sidebar = inSidebarMode();
  open.visible = false;
  open.closing = undefined;
  closeSidePanelEverywhere(open.tab, { sequence, sidebar, windowId: open.windowId });
  if (announced) {
    return;
  }
  const closing = ++closeSequence;
  open.closing = closing;
  open.closeAt = sequence;
  // Ardia's native close affects the whole window. Only an immediate Sidebar toggle owns that scope.
  if (pending || sidebar !== true) {
    dismiss(open, closing);

    return;
  }
  chrome.sidePanel.close({ tabId: open.tab }).catch(() => confirmPanelClose(open, closing));
}

export function confirmPanelClose (open, closing, visible = true) {
  const key = panelKey(open.windowId, open.tab);
  if (openPanels.get(key) !== open || open.closing !== closing) {
    return;
  }
  open.closing = undefined;
  if (lastOpen.get(open.tab) > open.closeAt && !pendingOpens.get(key)?.close) {
    if (visible) {
      dropPending(key);
      open.visible = true;
      markOwnClose(open.tab, false);
    }
  } else {
    open.visible = false;
    dismiss(open);
  }
}

export function finishOpening (key, open, inSidebarMode) {
  const pending = dropPending(key);
  if (pending?.close && (!pending.documentId || pending.documentId === open.port.sender?.documentId)) {
    closeRegisteredPanel(open, inSidebarMode, { pending });
  }
}

export function registerPanel (port, message) {
  const { windowId, tab } = message;
  const key = panelKey(windowId, tab);
  const open = { port, windowId, tab, embedded: message.embedded !== false, visible: message.visible !== false };
  openPanels.set(key, open);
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
  } else {
    recordOpen(pending.tabId, pending.windowId);
  }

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
    dismiss(open);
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
    const [source, own] = await Promise.all([
      chrome.tabs.get(tabId).catch(() => undefined),
      markOwnClose(tabId, false),
    ]);
    if (!own && source?.active && !source.discarded && !source.frozen && source.windowId === windowId && await inSidebarMode()) {
      await closeOtherSidePanels(source, sequence);
    }
  });
  chrome.sidePanel?.onOpened.addListener(({ windowId, tabId }) => {
    if (!Number.isInteger(tabId)) {
      return;
    }
    if (!pendingOpens.has(panelKey(windowId, tabId))) {
      noteOpen(tabId, windowId);
    }
    return markOwnClose(tabId, false);
  });
  chrome.tabs.onRemoved.addListener(retireTabPanel);
  chrome.windows?.onRemoved.addListener((windowId) => windowOpens.delete(windowId));
}
