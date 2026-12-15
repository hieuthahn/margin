import { installFrameProxy } from './frame-proxy.js';
import { canHostOverlay, controlOverlay } from './overlay.js';
import { mintPanelToken } from './panel-token.js';
import { hostsOverlay } from './platform.js';
import { closeRegisteredPanel, dropPending, expectSidePanelClose, flipPending, noteOpen, openPanels, panelKey, registerPanel, shownPanel, sidePanelStatus, trackOpen, watchSidePanels } from './side-panel-registry.js';
import { TOGGLE_COMMAND } from './shortcut.js';
import { watchTombstones } from './tombstone-sweeper.js';

const PANEL_PORT = 'margin-panel';
const OPEN_TABS_KEY = 'overlayTabs';
const RELOAD_GRACE_MS = 1500;
const LOADING_CHECK_MAX_MS = 10000;
const closeTimers = new Map();
const sidebarAction = globalThis.browser?.sidebarAction;
const nativePanel = Boolean(chrome.sidePanel) && !sidebarAction;
const MODE_MIRROR_KEY = 'sidebarMode';
let pushMode = Boolean(sidebarAction) && globalThis.localStorage?.getItem(MODE_MIRROR_KEY) === 'push';

/**
 * Set the display mode and mirror it into localStorage, which a cold Firefox event page reads synchronously where storage.local would cost the user gesture.
 * @param {unknown} sidebarMode
 */
function setPushMode (sidebarMode) {
  pushMode = sidebarMode === 'push';
  if (sidebarAction) {
    globalThis.localStorage?.setItem(MODE_MIRROR_KEY, pushMode ? 'push' : 'overlay');
  }
}

let modeKnown = false;
const modeLoaded = chrome.storage.local.get('sidebarMode').then(({ sidebarMode }) => {
  setPushMode(sidebarMode);
  modeKnown = true;
});

installFrameProxy();
watchTombstones();
chrome.sidePanel?.setOptions({ enabled: false }).catch(() => {});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'update') {
    healOpenSidebars();
  }
});

/**
 * Name the panel Firefox's sidebar shows for a tab: the tab's own in Sidebar mode and where a page cannot host the overlay, else null for the default.
 * @param {chrome.tabs.Tab} tab
 * @returns {string | null}
 */
function sidebarPanelPath (tab) {
  const wanted = tabPanelSource(tab.url) === null && (pushMode || (tab.url !== undefined && !canHostOverlay(tab.url)));

  return wanted ? `panel.html?tab=${tab.id}` : null;
}

/**
 * Enable a tab's own side panel ahead of any gesture where the browser should show it, and disable it elsewhere.
 * Disabling a tab closes other tabs' open panels in Chrome, so a sweep disables only an active tab without an open panel; showOverlay disables the one that hands over.
 * @param {chrome.tabs.Tab} tab
 * @param {{ force?: boolean, eager?: boolean, unlessOpen?: string }} [flags] force enables whatever the mode and the page; eager disables at once; unlessOpen skips the change while a panel under that key opens and checks again later
 * @returns {Promise<void>}
 */
async function syncTabPanel (tab, { force = false, eager = true, unlessOpen } = {}) {
  if (sidebarAction) {
    await sidebarAction.setPanel({ tabId: tab.id, panel: sidebarPanelPath(tab) }).catch((error) => console.error('sidebarAction.setPanel failed', error));

    return;
  }
  await modeLoaded;
  const current = await chrome.sidePanel.getOptions({ tabId: tab.id }).catch(() => ({}));
  const wanted = force || (tabPanelSource(tab.url) === null && (pushMode || (tab.url !== undefined && !canHostOverlay(tab.url))));
  if (!wanted && !eager) {
    return;
  }
  const options = wanted ? { tabId: tab.id, path: `panel.html?tab=${tab.id}`, enabled: true } : { tabId: tab.id, enabled: false };
  if (current.enabled === options.enabled && (!wanted || current.path === options.path)) {
    return;
  }
  if (unlessOpen !== undefined && await sidePanelStatus(unlessOpen, tab.id) !== 'gone') {
    syncClosedPanel(unlessOpen, tab.id);

    return;
  }
  await chrome.sidePanel.setOptions(options).catch((error) => console.error('sidePanel.setOptions failed', error));
}

/**
 * Point each tab at the browser's own side panel for Sidebar mode, and put the overlays away.
 * @returns {Promise<void>}
 */
async function applyMode () {
  if (!nativePanel && !sidebarAction) {
    return;
  }
  if (nativePanel) {
    // Ardia ignores openPanelOnActionClick and then drops the click, so the worker opens the panel itself.
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch((error) => console.error('sidePanel.setPanelBehavior failed', error));
  }
  await Promise.all((await chrome.tabs.query({})).map((tab) => syncTabPanel(tab, { eager: tab.active && !shownPanel(panelKey(tab.windowId, tab.id)) })));
  if (pushMode) {
    await Promise.all([...await loadOpenTabs()].map((tabId) => runOverlay(tabId, 'close').catch(() => {})));
  }
}

modeLoaded.then(applyMode);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.sidebarMode) {
    setPushMode(changes.sidebarMode.newValue);
    applyMode();
  }
});

if (nativePanel || sidebarAction) {
  chrome.tabs.onCreated.addListener((tab) => syncTabPanel(tab));
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'loading' || changeInfo.url) {
      syncTabPanel(tab);
    }
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    chrome.tabs.get(tabId).then((tab) => syncTabPanel(tab), () => {});
  });
}

/**
 * Sync the tab of a side panel that went away, checking again while it reloads; the browser closes a panel without telling it, even one still loading.
 * @param {string} key
 * @param {number} tabId
 * @param {number} [delay] how long to wait before this check, doubling while the panel loads
 */
function syncClosedPanel (key, tabId, delay = RELOAD_GRACE_MS) {
  clearTimeout(closeTimers.get(key));
  closeTimers.set(key, setTimeout(() => {
    closeTimers.delete(key);
    sidePanelStatus(key, tabId).then((status) => {
      if ((status === 'loading' || status === 'opening') && !pushMode) {
        syncClosedPanel(key, tabId, Math.min(delay * 2, LOADING_CHECK_MAX_MS));
      } else if (status === 'gone') {
        return chrome.tabs.get(tabId).then((tab) => syncTabPanel(tab, { eager: tab.active, unlessOpen: key }));
      }
    }).catch(() => {});
  }, delay));
}

const inSidebarMode = () => modeKnown ? pushMode : modeLoaded.then(() => pushMode);
watchSidePanels(inSidebarMode);

function finishOpening (key, open) {
  const pending = dropPending(key);
  if (pending?.close) {
    closeRegisteredPanel(open, inSidebarMode, { pending });
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PANEL_PORT) {
    return;
  }

  port.onMessage.addListener((message) => {
    if (message?.type === 'panel-ready') {
      const key = panelKey(message.windowId, message.tab);
      finishOpening(key, registerPanel(port, message));
    } else if (message?.type === 'panel-closing' || message?.type === 'panel-visibility') {
      for (const [key, open] of openPanels) {
        if (open.port !== port) {
          continue;
        }
        if (message.type === 'panel-closing') {
          closeRegisteredPanel(open, inSidebarMode, { announced: true });
        } else {
          open.closing = undefined;
          open.visible = message.visible !== false;
          if (open.visible) {
            finishOpening(key, open);
          }
        }
      }
    }
  });
  port.onDisconnect.addListener(() => {
    for (const [key, open] of openPanels) {
      if (open.port === port) {
        openPanels.delete(key);
        if (nativePanel && !open.embedded && Number.isInteger(open.tab)) {
          syncClosedPanel(key, open.tab);
        }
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
 * @returns {Promise<boolean>}
 */
async function runOverlay (tabId, action) {
  if (!hostsOverlay()) {
    return false;
  }
  const token = await mintPanelToken(tabId);
  const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: controlOverlay, args: [action, tabId, token] });

  return frame?.result === true;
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

async function returnToSource (panelTabId, sourceId, result) {
  if (result === 'overlay' || (sidebarAction && result === 'opened')) {
    const source = await chrome.tabs.get(sourceId).catch(() => undefined);
    if (!source || (result === 'overlay' && !canHostOverlay(source.url))) {
      return;
    }
    const chat = await chrome.tabs.get(panelTabId);
    if (!chat.active) {
      return;
    }
    await chrome.tabs.update(sourceId, { active: true });
    if (result === 'overlay' && !await runOverlay(sourceId, 'open').catch(() => false)) {
      result = 'failed';
    }
  }
  const current = await chrome.tabs.get(sourceId).catch(() => undefined);
  if (!current?.active) {
    return;
  }
  if (result === 'opened' || result === 'overlay') {
    await chrome.tabs.remove(panelTabId);
  } else if (result === 'failed') {
    await chrome.tabs.update(panelTabId, { active: true });
  }
}

/**
 * Enable and open a tab's side panel in one tick, so a tab syncTabPanel has not reached yet still opens and the open keeps the user gesture.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<void>}
 */
function openTabSidePanel (tab) {
  chrome.sidePanel.setOptions({ tabId: tab.id, path: `panel.html?tab=${tab.id}`, enabled: true }).catch((error) => console.error('sidePanel.setOptions failed', error));

  return chrome.sidePanel.open({ tabId: tab.id });
}

/**
 * Open Firefox's sidebar on a tab's own panel; neither call may follow an await, or the user gesture is lost.
 * @param {chrome.tabs.Tab} tab
 */
function openSidebar (tab) {
  sidebarAction.setPanel({ tabId: tab.id, panel: `panel.html?tab=${tab.id}` }).catch((error) => console.error('sidebarAction.setPanel failed', error));
  sidebarAction.open().catch((error) => console.error('sidebar open failed', error));
}

/**
 * Reopen the native panel on a tab panel's source for Sidebar mode, from the toolbar or shortcut; Firefox needs the call before any await, and a cold Chrome worker may lose the gesture while the mode loads.
 * @param {number} panelTabId
 * @param {number} sourceId
 * @param {number} windowId
 */
function returnToNativePanel (panelTabId, sourceId, windowId) {
  if (sidebarAction && pushMode) {
    openSidebar({ id: sourceId });
    returnToSource(panelTabId, sourceId, 'opened').catch((error) => console.error('return to source failed', error));

    return;
  }
  modeLoaded.then(async () => {
    if (!nativePanel || !pushMode) {
      return returnToSource(panelTabId, sourceId, 'overlay');
    }
    noteOpen(sourceId, windowId);
    const result = await chrome.tabs.update(sourceId, { active: true }).then(openTabSidePanel).then(() => 'opened', () => 'failed');

    return returnToSource(panelTabId, sourceId, result);
  }).catch((error) => console.error('return to source failed', error));
}

/**
 * Toggle the in-page overlay unless the tab is in Sidebar mode, whose panel the click already tried to open.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<void>}
 */
async function toggleOverlay (tab) {
  await modeLoaded;
  if (nativePanel && pushMode) {
    return;
  }
  await runOverlay(tab.id, 'toggle');
}

/**
 * Toggle the sidebar for a tab: its own side panel in Sidebar mode or where a page cannot host the overlay, the in-page overlay otherwise.
 * Until Floating mode is known, sidePanel.open runs first, before any await, so a cold worker keeps the gesture; a disabled panel falls back to the overlay.
 * @param {chrome.tabs.Tab | undefined} tab
 */
function toggleSidebar (tab) {
  if (tab?.windowId === undefined) {
    return;
  }

  const sourceId = tabPanelSource(tab.url);
  if (sourceId !== null) {
    returnToNativePanel(tab.id, sourceId, tab.windowId);

    return;
  }

  const open = shownPanel(panelKey(tab.windowId, tab.id)) ?? shownPanel(panelKey(tab.windowId));
  if (open?.embedded === false && sidebarAction) {
    sidebarAction.close().catch((error) => console.error('sidebar close failed', error));

    return;
  }
  if (open) {
    closeRegisteredPanel(open, inSidebarMode);

    return;
  }
  if (flipPending(panelKey(tab.windowId, tab.id))) {
    return;
  }

  const hostable = canHostOverlay(tab.url) && hostsOverlay();
  if (sidebarAction && (pushMode || !hostable)) {
    openSidebar(tab);

    return;
  }
  if (nativePanel && (!hostable || (modeKnown && pushMode))) {
    trackOpen(tab, openTabSidePanel(tab)).catch((error) => console.error('sidePanel.open failed', error));

    return;
  }
  if (nativePanel && hostable && modeKnown) {
    toggleOverlay(tab).catch((error) => console.error('overlay toggle failed', error));

    return;
  }
  if (nativePanel && hostable) {
    trackOpen(tab, chrome.sidePanel.open({ tabId: tab.id })).catch(() => toggleOverlay(tab)).catch((error) => console.error('overlay toggle failed', error));

    return;
  }
  if (hostable) {
    toggleOverlay(tab).catch((error) => console.error('overlay toggle failed', error));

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
  expectSidePanelClose(sourceId);
  const source = await chrome.tabs.get(sourceId);
  await chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html?source=${sourceId}`), index: source.index + 1, windowId: source.windowId });
  if (nativePanel) {
    await chrome.sidePanel.setOptions({ tabId: sourceId, enabled: false }).catch(() => {});
    await syncTabPanel(source);
  }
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
  if (nativePanel) {
    await syncTabPanel(tab);
  }

  return true;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'show-overlay' && Number.isInteger(message.tabId)) {
    showOverlay(message.tabId).then(sendResponse, () => sendResponse(false));

    return true;
  }
  if (message?.type === 'opening-side-panel' && sender.url?.startsWith(chrome.runtime.getURL('panel.html?'))) {
    const params = new URL(sender.url).searchParams;
    const target = params.get('source') ?? params.get('tab');
    if (target) {
      noteOpen(Number(target), sender.tab?.windowId);
    }
  } else if (message?.type === 'overlay-state' && sender.tab?.id !== undefined) {
    markTab(sender.tab.id, message.open);
  } else if (message?.type === 'open-in-tab' && Number.isInteger(message.tabId)) {
    openInTab(message.tabId).catch((error) => console.error('open in tab failed', error));
  } else if (message?.type === 'return-to-source' && sender.tab?.id !== undefined && tabPanelSource(sender.url) !== null) {
    returnToSource(sender.tab.id, tabPanelSource(sender.url), message.result).catch((error) => console.error('return to source failed', error));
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
