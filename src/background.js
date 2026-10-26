import { installFrameProxy } from './frame-proxy.js';
import { canHostOverlay, controlOverlay } from './overlay.js';
import { mintPanelToken } from './panel-token.js';
import { hostsOverlay } from './platform.js';
import { TOGGLE_COMMAND } from './shortcut.js';

const PANEL_PORT = 'margin-panel';
const OPEN_TABS_KEY = 'overlayTabs';
const openPanels = new Map();
const sidebarAction = globalThis.browser?.sidebarAction;
let pushMode = false;
let modeKnown = false;
const modeLoaded = chrome.storage.local.get('sidebarMode').then(({ sidebarMode }) => {
  pushMode = sidebarMode === 'push';
  modeKnown = true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.sidebarMode) {
    pushMode = changes.sidebarMode.newValue === 'push';
    modeKnown = true;
  }
});

installFrameProxy();
chrome.sidePanel?.setOptions({ enabled: false }).catch(() => {});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'update') {
    healOpenSidebars();
  }
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
});

/**
 * Name a side panel in the registry: a panel bound to a tab by its tab, any other by its window.
 * @param {number} windowId
 * @param {number | null | undefined} tabId
 * @returns {string}
 */
function panelKey (windowId, tabId) {
  return Number.isInteger(tabId) ? `tab:${tabId}` : `window:${windowId}`;
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PANEL_PORT) {
    return;
  }

  port.onMessage.addListener((message) => {
    if (message?.type === 'panel-ready') {
      openPanels.set(panelKey(message.windowId, message.tab), { port, embedded: message.embedded !== false });
    }
  });
  port.onDisconnect.addListener(() => {
    for (const [key, open] of openPanels) {
      if (open.port === port) {
        openPanels.delete(key);
      }
    }
  });
});

/**
 * Read the ids of tabs whose in-page sidebar is open.
 * @returns {Promise<Set<number>>}
 */
async function loadOpenTabs () {
  const stored = await chrome.storage.session.get(OPEN_TABS_KEY);

  return new Set(stored[OPEN_TABS_KEY] ?? []);
}

/**
 * Remember whether a tab's in-page sidebar is open, so it survives navigation.
 * @param {number} tabId
 * @param {boolean} open
 * @returns {Promise<void>}
 */
async function markTab (tabId, open) {
  const openTabs = await loadOpenTabs();
  if (open) {
    openTabs.add(tabId);
  } else {
    openTabs.delete(tabId);
  }
  await chrome.storage.session.set({ [OPEN_TABS_KEY]: [...openTabs] });
}

/**
 * Run an overlay action in a tab, arming a fresh token in case the action frames a new panel.
 * @param {number} tabId
 * @param {Parameters<typeof controlOverlay>[0]} action
 * @returns {Promise<void>}
 */
async function runOverlay (tabId, action) {
  if (!hostsOverlay()) {
    return;
  }
  const token = await mintPanelToken(tabId);
  await chrome.scripting.executeScript({ target: { tabId }, func: controlOverlay, args: [action, tabId, token] });
}

/**
 * Replace sidebars left over from the previous version with a working one, so each tab keeps exactly one.
 * @returns {Promise<void>}
 */
async function healOpenSidebars () {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  await Promise.all(tabs.filter((tab) => canHostOverlay(tab.url)).map((tab) => runOverlay(tab.id, 'heal').catch(() => {})));
}

/**
 * Read the source tab id from a Margin tab panel URL.
 * @param {string | undefined} url
 * @returns {number | null} null when the URL is not a tab panel
 */
function tabPanelSource (url) {
  const panel = new URL(chrome.runtime.getURL('panel.html'));
  const parsed = URL.canParse(url ?? '') ? new URL(url) : null;
  const source = parsed?.origin === panel.origin && parsed.pathname === panel.pathname ? parsed.searchParams.get('source') : null;

  return source !== null && Number.isInteger(Number(source)) ? Number(source) : null;
}

/**
 * Close a tab panel and continue its chat in the source tab's overlay; a missing source leaves the panel alone.
 * @param {number} panelTabId
 * @param {number} sourceId
 * @returns {Promise<void>}
 */
async function returnToSource (panelTabId, sourceId) {
  const source = await chrome.tabs.get(sourceId).catch(() => undefined);
  if (!source) {
    return;
  }
  await chrome.tabs.update(sourceId, { active: true });
  if (canHostOverlay(source.url)) {
    await runOverlay(sourceId, 'open');
  }
  await chrome.tabs.remove(panelTabId);
}

/**
 * Bind the browser's side panel to a tab and open it; sidePanel.open must stay the first call that waits, to keep the user gesture.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<void>}
 */
function openTabSidePanel (tab) {
  chrome.sidePanel.setOptions({ tabId: tab.id, path: `panel.html?tab=${tab.id}`, enabled: true }).catch((error) => console.error('sidePanel.setOptions failed', error));

  return chrome.sidePanel.open({ tabId: tab.id });
}

/**
 * Toggle the sidebar for a tab: the tab's own side panel in Sidebar mode and where a page cannot host the overlay, the in-page overlay otherwise.
 * @param {chrome.tabs.Tab | undefined} tab
 */
function toggleSidebar (tab) {
  if (tab?.windowId === undefined) {
    return;
  }

  const sourceId = tabPanelSource(tab.url);
  if (sourceId !== null) {
    returnToSource(tab.id, sourceId).catch((error) => console.error('return to source failed', error));

    return;
  }

  if (chrome.sidePanel && !sidebarAction && !modeKnown) {
    modeLoaded.then(() => toggleSidebar(tab));

    return;
  }

  const open = openPanels.get(panelKey(tab.windowId, tab.id)) ?? openPanels.get(panelKey(tab.windowId));
  if (open?.embedded === false && sidebarAction) {
    sidebarAction.close().catch((error) => console.error('sidebar close failed', error));

    return;
  }
  if (open) {
    open.port.postMessage({ type: 'close' });

    return;
  }

  const hostable = canHostOverlay(tab.url) && hostsOverlay();
  if (chrome.sidePanel && !sidebarAction && (pushMode || !hostable)) {
    openTabSidePanel(tab).catch((error) => {
      console.error('sidePanel.open failed', error);
      if (hostable) {
        runOverlay(tab.id, 'toggle').catch(() => {});
      }
    });

    return;
  }
  if (hostable) {
    runOverlay(tab.id, 'toggle').catch((error) => console.error('overlay toggle failed', error));

    return;
  }

  // Firefox shows its own sidebar where a page cannot host the overlay, such as about: pages and the add-ons site.
  if (sidebarAction) {
    sidebarAction.open().catch((error) => console.error('sidebar open failed', error));

    return;
  }

  // Safari has no side panel API, and its page process crashes when the overlay frames the panel, so it gets a small window.
  if (!chrome.sidePanel) {
    chrome.windows.create({ url: chrome.runtime.getURL('panel.html'), type: 'popup', width: 420, height: 760 }).catch((error) => console.error('panel window failed', error));

    return;
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === TOGGLE_COMMAND) {
    chrome.storage.local.set({ shortcutUsedAt: Date.now() });
    toggleSidebar(tab);
  }
});

chrome.action.onClicked.addListener(toggleSidebar);

/**
 * Continue a tab's chat in a browser tab of its own beside it, and put the in-page sidebar away.
 * @param {number} sourceId
 * @returns {Promise<void>}
 */
async function openInTab (sourceId) {
  const source = await chrome.tabs.get(sourceId);
  await chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html?source=${sourceId}`), index: source.index + 1, windowId: source.windowId });
  await runOverlay(sourceId, 'close').catch(() => {});
  await markTab(sourceId, false);
}

/**
 * Show a tab's in-page sidebar for a side panel that hands the chat over to it.
 * @param {number} tabId
 * @returns {Promise<boolean>} whether the page could host the sidebar
 */
async function showOverlay (tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab || !canHostOverlay(tab.url) || !hostsOverlay()) {
    return false;
  }
  await runOverlay(tabId, 'open');

  return true;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'show-overlay' && Number.isInteger(message.tabId)) {
    showOverlay(message.tabId).then(sendResponse, () => sendResponse(false));

    return true;
  }
  if (message?.type === 'overlay-state' && sender.tab?.id !== undefined) {
    markTab(sender.tab.id, message.open);
  } else if (message?.type === 'open-in-tab' && Number.isInteger(message.tabId)) {
    openInTab(message.tabId).catch((error) => console.error('open in tab failed', error));
  } else if (message?.type === 'return-to-source' && sender.tab?.id !== undefined && tabPanelSource(sender.url) !== null) {
    returnToSource(sender.tab.id, tabPanelSource(sender.url)).catch((error) => console.error('return to source failed', error));
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !canHostOverlay(tab.url)) {
    return;
  }
  const openTabs = await loadOpenTabs();
  if (openTabs.has(tabId)) {
    runOverlay(tabId, 'restore').catch(() => markTab(tabId, false));
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  markTab(tabId, false);
});
