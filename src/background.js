import { installFrameProxy } from './frame-proxy.js';
import { canHostOverlay, controlOverlay } from './overlay.js';
import { mintPanelToken } from './panel-token.js';
import { hostsOverlay } from './platform.js';
import { TOGGLE_COMMAND } from './shortcut.js';

const PANEL_PORT = 'margin-panel';
const OPEN_TABS_KEY = 'overlayTabs';
const openPanels = new Map();
const sidebarAction = globalThis.browser?.sidebarAction;

installFrameProxy();

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'update') {
    healOpenSidebars();
  }
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PANEL_PORT) {
    return;
  }

  port.onMessage.addListener((message) => {
    if (message?.type === 'panel-ready') {
      openPanels.set(message.windowId, { port, embedded: message.embedded !== false });
    }
  });
  port.onDisconnect.addListener(() => {
    for (const [windowId, open] of openPanels) {
      if (open.port === port) {
        openPanels.delete(windowId);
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
 * Toggle the sidebar for a tab: in-page on web pages, the browser side panel elsewhere.
 * @param {chrome.tabs.Tab | undefined} tab
 */
function toggleSidebar (tab) {
  if (tab?.windowId === undefined) {
    return;
  }

  const open = openPanels.get(tab.windowId);
  if (open?.embedded === false && sidebarAction) {
    sidebarAction.close().catch((error) => console.error('sidebar close failed', error));

    return;
  }
  if (open) {
    open.port.postMessage({ type: 'close' });

    return;
  }

  if (canHostOverlay(tab.url) && hostsOverlay()) {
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
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
    console.error('sidePanel.open failed', error);
  });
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

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === 'overlay-state' && sender.tab?.id !== undefined) {
    markTab(sender.tab.id, message.open);
  } else if (message?.type === 'open-in-tab' && Number.isInteger(message.tabId)) {
    openInTab(message.tabId).catch((error) => console.error('open in tab failed', error));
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
