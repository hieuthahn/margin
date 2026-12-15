import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeSidePanelEverywhere, flipPending, openPanels, panelKey, trackOpen, watchSidePanels, dropPending } from '../src/side-panel-registry.js';

const refuse = () => {
  let reject;
  const opening = new Promise((_resolve, rejectOpen) => {
    reject = rejectOpen;
  });

  return { opening, reject: () => reject(new Error('No active side panel')) };
};

test('a refused open that a second click cancelled settles quietly, so no overlay opens in its place', async () => {
  const tab = { windowId: 1, id: 11 };
  const { opening, reject } = refuse();
  const tracked = trackOpen(tab, opening);
  assert.equal(flipPending(panelKey(tab.windowId, tab.id)), true);
  reject();
  await assert.doesNotReject(tracked);
  assert.equal(flipPending(panelKey(tab.windowId, tab.id)), false);
});

test('a refused open after a triple click still fails, so the caller falls back to the overlay', async () => {
  const tab = { windowId: 1, id: 12 };
  const { opening, reject } = refuse();
  const tracked = trackOpen(tab, opening);
  flipPending(panelKey(tab.windowId, tab.id));
  flipPending(panelKey(tab.windowId, tab.id));
  reject();
  await assert.rejects(tracked, /No active side panel/);
  assert.equal(flipPending(panelKey(tab.windowId, tab.id)), false);
});

test('a refused open with no second click fails, so the caller falls back to the overlay', async () => {
  const tab = { windowId: 1, id: 13 };
  const { opening, reject } = refuse();
  const tracked = trackOpen(tab, opening);
  reject();
  await assert.rejects(tracked, /No active side panel/);
});

/**
 * Stand in for the browser: session storage, the side panel contexts it lists, and a sidePanel.close that records its calls.
 * @param {{ listed?: Array<string>, refuse?: Array<number> }} [options]
 * @returns {{ closed: Array<number>, session: Record<string, unknown> }}
 */
function fakeBrowser ({ listed = [], refuse = [] } = {}) {
  const closed = [];
  const session = {};
  globalThis.chrome = {
    storage: { session: { get: async (key) => ({ [key]: session[key] }), set: async (values) => Object.assign(session, values) } },
    tabs: {
      get: async (id) => ({ id, windowId: 1, active: true }),
      onRemoved: { addListener: (listener) => { chrome.tabs.removeTab = listener; } },
    },
    runtime: { getContexts: async () => listed.map((documentUrl) => ({ documentUrl })) },
    sidePanel: {
      onClosed: { addListener: (listener) => { chrome.sidePanel.reportClose = listener; } },
      onOpened: { addListener: () => {} },
      close: async ({ tabId }) => {
        closed.push(tabId);
        if (refuse.includes(tabId)) {
          throw new Error('No active side panel');
        }
      },
    },
  };

  return { closed, session };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a close through Margin closes every other tab panel without any close event from the browser', async () => {
  const { closed } = fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=23', 'about:blank'] });
  openPanels.clear();
  openPanels.set('tab:21', { port: {}, embedded: false, visible: true, tab: 21 });
  openPanels.set('tab:22', { port: {}, embedded: false, visible: false, tab: 22 });
  openPanels.set('window:1', { port: {}, embedded: true, visible: true, tab: 24 });
  await closeSidePanelEverywhere(21);
  await settle();
  assert.deepEqual(closed.sort(), [22, 23]);
  openPanels.clear();
});

test('a close the browser refuses leaves no own-close mark behind', async () => {
  const { session } = fakeBrowser({ refuse: [32] });
  openPanels.clear();
  openPanels.set('tab:32', { port: {}, embedded: false, visible: false, tab: 32 });
  openPanels.set('tab:33', { port: {}, embedded: false, visible: false, tab: 33 });
  await closeSidePanelEverywhere(31);
  await settle();
  assert.deepEqual(session.sidePanelOwnCloses.sort(), [31, 33]);
  openPanels.clear();
});

test('a refused close keeps the own-close mark an earlier close of the same tab set', async () => {
  const { session } = fakeBrowser({ refuse: [43] });
  session.sidePanelOwnCloses = [43];
  openPanels.clear();
  openPanels.set('tab:43', { port: {}, embedded: false, visible: false, tab: 43 });
  await closeSidePanelEverywhere(41);
  await settle();
  assert.deepEqual(session.sidePanelOwnCloses.sort(), [41, 43]);
  openPanels.clear();
});

test('unloading an inactive, sleeping or frozen tab cannot dismiss the panel in use', async () => {
  const { closed, session } = fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=55'] });
  watchSidePanels(() => true);
  for (const state of [{ active: false }, { discarded: true }, { frozen: true }]) {
    chrome.tabs.get = async (id) => ({ id, windowId: 1, active: true, ...(id === 51 ? state : {}) });
    chrome.sidePanel.reportClose({ tabId: 51, windowId: 1 });
    await settle();
  }
  assert.deepEqual(closed, []);
  assert.deepEqual(session, {});
});

test('a new open wins while the previous close waits for the browser panel list', async () => {
  const { closed, session } = fakeBrowser();
  const { promise, resolve } = Promise.withResolvers();
  const requested = Promise.withResolvers();
  chrome.runtime.getContexts = () => {
    requested.resolve();

    return promise;
  };
  const closing = closeSidePanelEverywhere(61);
  await requested.promise;
  await trackOpen({ id: 62, windowId: 1 }, Promise.resolve());
  resolve([{ documentUrl: 'chrome-extension://id/panel.html?tab=62' }]);
  await closing;
  await settle();
  dropPending('tab:62');
  assert.deepEqual(closed, []);
  assert.deepEqual(session.sidePanelOwnCloses, [61]);
});

test('removing a tab forgets an unfinished open even when the browser never replies', async () => {
  fakeBrowser();
  watchSidePanels(() => true);
  await trackOpen({ id: 71, windowId: 1 }, Promise.resolve());
  chrome.tabs.removeTab(71, { windowId: 1 });
  assert.equal(flipPending('tab:71'), false);
});
