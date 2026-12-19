import { returnChat, tabPanelSource } from './chat-return.js';
import { installFrameProxy } from './frame-proxy.js';
import { canHostOverlay, controlOverlay } from './overlay.js';
import { mintPanelToken } from './panel-token.js';
import { hostsOverlay } from './platform.js';
import { closeRegisteredPanel, confirmPanelClose, finishOpening, flipPending, noteOpen, openPanels, panelKey, panelRevision, registerPanel, shownPanel, sidePanelStatus, trackOpen, watchSidePanels, windowPanelTabs } from './side-panel-registry.js';
import { TOGGLE_COMMAND } from './shortcut.js';
import { watchTombstones } from './tombstone-sweeper.js';

const PANEL_PORT = 'margin-panel';
const OPEN_TABS_KEY = 'overlayTabs';
const RELOAD_GRACE_MS = 1500;
const CLOSED_CHECK_MS = 100;
const LOADING_CHECK_MAX_MS = 10000;
const KEEP_ALIVE_MS = 25000;
const closeTimers = new Map();
let keepAlive;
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
 * Keep a tab's own side panel enabled only where the user opened it, plus the active tab of a window with no panel, so a cold worker's first click opens it.
 * Ardia shows any enabled tab panel on a tab switch, and Chrome closes the shown panel when a background tab is disabled, so a background tab stays as it is while its window shows a panel.
 * @param {chrome.tabs.Tab} tab
 * @param {{ eager?: boolean, unlessOpen?: { key: string, revision?: number }, panels?: Set<number>, hiddenClosed?: boolean }} [flags] Skip stale disconnect checks, defer changes while a panel opens, reuse the window's panel tabs, and count a hidden panel of the tab as closed.
 * @returns {Promise<void>}
 */
async function syncTabPanel (tab, { eager = true, unlessOpen, panels, hiddenClosed = false } = {}) {
  if (sidebarAction) {
    await sidebarAction.setPanel({ tabId: tab.id, panel: sidebarPanelPath(tab) }).catch((error) => console.error('sidebarAction.setPanel failed', error));

    return;
  }
  await modeLoaded;
  const revision = panelRevision(tab.id);
  const [current, withPanel] = await Promise.all([
    chrome.sidePanel.getOptions({ tabId: tab.id }).catch(() => ({})),
    panels ?? windowPanelTabs(tab.windowId),
  ]);
  const key = panelKey(tab.windowId, tab.id);
  const hiddenHere = hiddenClosed && openPanels.has(key) && !shownPanel(key);
  const wanted = (withPanel.has(tab.id) && !hiddenHere) || (sidebarPanelPath(tab) !== null && tab.active && withPanel.size === 0);
  if (!wanted && !eager) {
    return;
  }
  const options = wanted ? { tabId: tab.id, path: `panel.html?tab=${tab.id}`, enabled: true } : { tabId: tab.id, enabled: false };
  if (current.enabled === options.enabled && (!wanted || current.path === options.path)) {
    return;
  }
  if (!wanted && (panelRevision(tab.id) !== revision || (!tab.active && await activeTabShowsPanel(tab.windowId, withPanel)))) {
    return;
  }
  if (unlessOpen) {
    const status = await sidePanelStatus(unlessOpen.key, tab.id);
    if (panelRevision(tab.id) !== unlessOpen.revision) {
      return;
    }
    if (status !== 'gone') {
      syncClosedPanel(unlessOpen.key, tab.id);

      return;
    }
  }
  await chrome.sidePanel.setOptions(options).catch((error) => console.error('sidePanel.setOptions failed', error));
}

/**
 * Tell whether the active tab of a window has a side panel of its own.
 * @param {number} windowId
 * @param {Set<number>} panels
 * @returns {Promise<boolean>}
 */
async function activeTabShowsPanel (windowId, panels) {
  const [active] = await chrome.tabs.query({ active: true, windowId }).catch(() => []);

  return Boolean(active && panels.has(active.id));
}

/**
 * Sync the active tab beside a tab whose panel went away, so it can take a cold click once its window shows no panel.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<void>}
 */
async function syncActiveTab (tab) {
  const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
  if (active && active.id !== tab.id && manages(active)) {
    await syncTabPanel(active);
  }
}

/**
 * Tell whether the worker can judge a tab's panel: Floating mode needs the tab's address, which only tabs with site access reveal.
 * @param {chrome.tabs.Tab} tab
 * @returns {boolean}
 */
function manages (tab) {
  return tab.url !== undefined || pushMode || Boolean(sidebarAction);
}

/**
 * Sync every tab of a window after its active tab changed, so the tab left behind stops showing a panel the user never opened there.
 * @param {number} windowId
 * @returns {Promise<void>}
 */
async function syncWindowPanels (windowId) {
  const [tabs, panels] = await Promise.all([chrome.tabs.query({ windowId }).catch(() => []), windowPanelTabs(windowId)]);
  await Promise.all(tabs.filter(manages).map((tab) => syncTabPanel(tab, { panels })));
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
  await Promise.all((await chrome.tabs.query({})).map((tab) => syncTabPanel(tab, { eager: tab.active && !shownPanel(panelKey(tab.windowId, tab.id)), hiddenClosed: tab.active })));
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
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    if (nativePanel) {
      modeLoaded.then(() => syncWindowPanels(windowId)).catch(() => {});
    } else {
      chrome.tabs.get(tabId).then(syncTabPanel, () => {});
    }
  });
}

/**
 * Keep the worker awake while a side panel is open: only the active tab is enabled ahead of a click then, so a cold worker would drop a click on another tab.
 * An extension API call resets the worker's idle timer.
 */
function holdWorker () {
  const needed = nativePanel && [...openPanels.values()].some((open) => !open.embedded && !open.closed);
  if (needed && !keepAlive) {
    keepAlive = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}), KEEP_ALIVE_MS);
  } else if (!needed && keepAlive) {
    clearInterval(keepAlive);
    keepAlive = undefined;
  }
}

/**
 * Disable the tab of a panel closed on request at once, since Ardia may only hide its document and would show it again on a return to the tab.
 * @param {{ closed?: boolean, embedded: boolean, tab: number | null }} open
 */
function settleClosed (open) {
  holdWorker();
  if (nativePanel && open.closed && !open.embedded && Number.isInteger(open.tab)) {
    chrome.tabs.get(open.tab).then((tab) => tab.active && syncTabPanel(tab), () => {});
  }
}

/**
 * Sync the tab of a side panel that went away, checking again while it reloads; the browser closes a panel without telling it, even one still loading.
 * @param {string} key
 * @param {number} tabId
 * @param {number} [delay] how long to wait before this check, doubling while the panel loads
 */
function syncClosedPanel (key, tabId, delay = RELOAD_GRACE_MS) {
  const revision = panelRevision(tabId);
  clearTimeout(closeTimers.get(key));
  closeTimers.set(key, setTimeout(() => {
    closeTimers.delete(key);
    sidePanelStatus(key, tabId).then((status) => {
      if (panelRevision(tabId) !== revision) {
        return;
      }
      if (status === 'loading' || status === 'opening') {
        syncClosedPanel(key, tabId, Math.min(delay * 2, LOADING_CHECK_MAX_MS));
      } else if (status === 'gone') {
        return chrome.tabs.get(tabId).then((tab) => Promise.all([syncTabPanel(tab, { unlessOpen: { key, revision } }), syncActiveTab(tab)]));
      }
    }).catch(() => {});
  }, delay));
}

watchSidePanels();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PANEL_PORT) {
    return;
  }

  port.onMessage.addListener((message) => {
    if (message?.type === 'panel-ready') {
      const key = panelKey(message.windowId, message.tab);
      finishOpening(key, registerPanel(port, message));
      holdWorker();
    } else if (message?.type === 'panel-closing' || message?.type === 'panel-visibility' || message?.type === 'confirm-close') {
      for (const [key, open] of openPanels) {
        if (open.port !== port) {
          continue;
        }
        if (message.type === 'panel-closing') {
          closeRegisteredPanel(open, { announced: true });
          settleClosed(open);
        } else if (message.type === 'confirm-close') {
          confirmPanelClose(open, message.confirm, message.visible);
          settleClosed(open);
        } else {
          open.visible = message.visible !== false;
          if (open.visible) {
            open.closed = false;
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
          syncClosedPanel(key, open.tab, open.visible ? RELOAD_GRACE_MS : CLOSED_CHECK_MS);
        }
      }
    }
    holdWorker();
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
  return sidebarAction.open().then(() => true, (error) => {
    console.error('sidebar open failed', error);

    return false;
  });
}

function returnToNativePanel (panelTabId, sourceId) {
  const firefoxOpen = sidebarAction && pushMode ? openSidebar({ id: sourceId }) : undefined;
  modeLoaded.then(() => returnChat(panelTabId, sourceId, {
    sidebar: pushMode,
    prepare: (source) => noteOpen(source.id, source.windowId),
    openNative: async (source) => firefoxOpen ?? (nativePanel && openTabSidePanel(source).then(() => true)),
    openOverlay: (id) => runOverlay(id, 'open'),
  })).catch((error) => console.error('return to source failed', error));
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
    returnToNativePanel(tab.id, sourceId);

    return;
  }

  const open = shownPanel(panelKey(tab.windowId, tab.id)) ?? shownPanel(panelKey(tab.windowId));
  if (open?.embedded === false && sidebarAction) {
    sidebarAction.close().catch((error) => console.error('sidebar close failed', error));

    return;
  }
  if (open) {
    closeRegisteredPanel(open);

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
  if (!await runOverlay(tabId, 'open')) {
    return false;
  }
  if (nativePanel) {
    const handing = openPanels.get(panelKey(tab.windowId, tabId));
    if (handing) {
      closeRegisteredPanel(handing, { announced: true });
    }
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
      noteOpen(Number(target), message.sourceWindowId ?? sender.tab?.windowId);
    }
  } else if (message?.type === 'overlay-state' && sender.tab?.id !== undefined) {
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

chrome.tabs.onRemoved.addListener((tabId, { windowId, isWindowClosing }) => {
  markTab(tabId, false);
  if (nativePanel && !isWindowClosing) {
    syncActiveTab({ id: tabId, windowId }).catch(() => {});
  }
});
