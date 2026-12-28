import { openPanels, panelEpoch, panelKey, panelRevision, shownPanel, sidePanelStatus, windowPanelTabs } from './side-panel-registry.js';

const SYNC_ATTEMPTS = 3;

/**
 * Build a reader one pass over many tabs shares: it reads the panel tabs of a window once, and again only after a panel change.
 * @returns {(windowId: number) => Promise<Set<number>>}
 */
function shareWindowReads () {
  const reads = new Map();

  return (windowId) => {
    const epoch = panelEpoch();
    if (reads.get(windowId)?.epoch !== epoch) {
      reads.set(windowId, { epoch, tabs: windowPanelTabs(windowId) });
    }

    return reads.get(windowId).tabs;
  };
}

/**
 * Build the syncs that keep each tab's side panel enabled only where it belongs.
 * @param {{ modeLoaded: Promise<void>, sidebarAction: object | undefined, panelPath: (tab: chrome.tabs.Tab) => string | null, isPushMode: () => boolean, recheckClosed: (key: string, tabId: number) => void }} deps
 * @returns {{ syncTabPanel: Function, syncActiveTab: Function, syncWindowPanels: Function, syncTabs: Function }}
 */
export function createTabPanelSync ({ modeLoaded, sidebarAction, panelPath, isPushMode, recheckClosed }) {
  /**
   * Keep a tab's own side panel enabled only where the user opened it, plus the active tab of a window with no panel, so a cold worker's first click opens it.
   * A panel change during the reads starts the sync over. A panel can also go away uncounted, so on a wake the active tab and any write read for themselves, and a write that falls through syncs the active tab again.
   * @param {chrome.tabs.Tab} tab
   * @param {{ eager?: boolean, unlessOpen?: { key: string, revision?: number }, panels?: { tabs: Set<number>, epoch: number }, wake?: { readPanels: (windowId: number) => Promise<Set<number>>, flagsOf: Function }, hiddenClosed?: boolean }} [flags] Skip stale disconnect checks, defer changes while a panel opens, reuse the window's panel tabs read at an epoch, share the reads of a wake, and count a hidden panel of the tab as closed.
   * @returns {Promise<void>}
   */
  async function syncTabPanel (tab, flags = {}) {
    if (sidebarAction) {
      await sidebarAction.setPanel({ tabId: tab.id, panel: panelPath(tab) }).catch((error) => console.error('sidebarAction.setPanel failed', error));

      return;
    }
    await modeLoaded;
    let latest = tab;
    for (let attempt = 0; attempt < SYNC_ATTEMPTS && latest; attempt += 1) {
      const epoch = panelEpoch();
      const shared = latest.active ? undefined : flags.wake?.readPanels(latest.windowId);
      let options = await planTabPanel(latest, flags, shared ?? (flags.panels?.epoch === epoch ? flags.panels.tabs : undefined));
      if (options && shared && panelEpoch() === epoch) {
        options = await planTabPanel(latest, flags);
        if (!options) {
          await syncActiveTab(latest, flags.wake.flagsOf);
        }
      }
      if (panelEpoch() === epoch) {
        if (options) {
          await chrome.sidePanel.setOptions(options).catch((error) => console.error('sidePanel.setOptions failed', error));
        }

        return;
      }
      latest = await chrome.tabs.get(tab.id).catch(() => undefined);
    }
  }

  /**
   * Decide the side panel options a tab needs, or null to leave them as they are.
   * Ardia shows any enabled tab panel on a tab switch, and Chrome closes the shown panel when a background tab is disabled, so a background tab stays as it is while its window shows a panel.
   * @param {chrome.tabs.Tab} tab
   * @param {{ eager?: boolean, unlessOpen?: { key: string, revision?: number }, hiddenClosed?: boolean }} flags
   * @param {Set<number> | Promise<Set<number>>} [panels]
   * @returns {Promise<chrome.sidePanel.PanelOptions | null>}
   */
  async function planTabPanel (tab, { eager = true, unlessOpen, hiddenClosed = false }, panels) {
    const [stored, panelTabs] = await Promise.all([
      chrome.sidePanel.getOptions({ tabId: tab.id }).catch(() => ({})),
      panels ?? windowPanelTabs(tab.windowId),
    ]);
    const key = panelKey(tab.windowId, tab.id);
    const hiddenHere = hiddenClosed && openPanels.has(key) && !shownPanel(key);
    const wanted = (panelTabs.has(tab.id) && !hiddenHere) || (panelPath(tab) !== null && tab.active && panelTabs.size === 0);
    if (!wanted && !eager) {
      return null;
    }
    const options = wanted ? { tabId: tab.id, path: `panel.html?tab=${tab.id}`, enabled: true } : { tabId: tab.id, enabled: false };
    if (stored.enabled === options.enabled && (!wanted || stored.path === options.path)) {
      return null;
    }
    if (!wanted && !tab.active && await activeTabShowsPanel(tab.windowId, panelTabs)) {
      return null;
    }
    if (unlessOpen) {
      const status = await sidePanelStatus(unlessOpen.key, tab.id);
      if (panelRevision(tab.id) !== unlessOpen.revision) {
        return null;
      }
      if (status !== 'gone') {
        recheckClosed(unlessOpen.key, tab.id);

        return null;
      }
    }

    return options;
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
   * @param {(tab: chrome.tabs.Tab) => { eager?: boolean, hiddenClosed?: boolean }} [flagsOf]
   * @returns {Promise<void>}
   */
  async function syncActiveTab (tab, flagsOf = () => ({})) {
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
    if (active && active.id !== tab.id && manages(active)) {
      await syncTabPanel(active, flagsOf(active));
    }
  }

  /**
   * Tell whether the worker can judge a tab's panel: Floating mode needs the tab's address, which only tabs with site access reveal.
   * @param {chrome.tabs.Tab} tab
   * @returns {boolean}
   */
  function manages (tab) {
    return tab.url !== undefined || isPushMode() || Boolean(sidebarAction);
  }

  /**
   * Sync every tab of a window after its active tab changed, so the tab left behind stops showing a panel the user never opened there.
   * @param {number} windowId
   * @returns {Promise<void>}
   */
  async function syncWindowPanels (windowId) {
    const epoch = panelEpoch();
    const [tabs, panelTabs] = await Promise.all([chrome.tabs.query({ windowId }).catch(() => []), windowPanelTabs(windowId)]);
    await Promise.all(tabs.filter(manages).map((tab) => syncTabPanel(tab, { panels: { tabs: panelTabs, epoch } })));
  }

  /**
   * Sync many tabs at once, sharing one read of each window's panels among its background tabs.
   * @param {chrome.tabs.Tab[]} tabs
   * @param {(tab: chrome.tabs.Tab) => { eager?: boolean, hiddenClosed?: boolean }} flagsOf
   * @returns {Promise<void>}
   */
  async function syncTabs (tabs, flagsOf) {
    const wake = { readPanels: shareWindowReads(), flagsOf };
    await Promise.all(tabs.map((tab) => syncTabPanel(tab, { ...flagsOf(tab), wake })));
  }

  return { syncTabPanel, syncActiveTab, syncWindowPanels, syncTabs };
}
