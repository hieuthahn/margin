import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeRegisteredPanel, confirmPanelClose, noteOpen, registerPanel, shownPanel, flipPending, openPanels, panelKey, trackOpen, watchSidePanels, windowPanelTabs, dropPending } from '../src/side-panel-registry.js';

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
 * @param {{ listed?: Array<string>, windows?: Record<number, number> }} [options] windows maps a listed tab to its window, 1 by default
 * @returns {{ closed: Array<number>, session: Record<string, unknown> }}
 */
function fakeBrowser ({ listed = [], windows = {} } = {}) {
  const closed = [];
  const session = {};
  globalThis.chrome = {
    storage: { session: { get: async (key) => ({ [key]: session[key] }), set: async (values) => Object.assign(session, values) } },
    tabs: {
      get: async (id) => ({ id, windowId: 1, active: true }),
      query: async ({ windowId }) => listed.map((documentUrl) => Number(new URL(documentUrl).searchParams.get('tab'))).filter((id) => id && (windows[id] ?? 1) === windowId).map((id) => ({ id, windowId })),
      onRemoved: { addListener: (listener) => { chrome.tabs.removeTab = listener; } },
    },
    runtime: { getContexts: async () => listed.map((documentUrl) => ({ documentUrl })) },
    sidePanel: {
      onClosed: { addListener: (listener) => { chrome.sidePanel.reportClose = listener; } },
      onOpened: { addListener: (listener) => { chrome.sidePanel.reportOpen = listener; } },
      close: async ({ tabId }) => {
        closed.push(tabId);
      },
    },
  };

  return { closed, session };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a close through Margin asks only that panel to close, never the browser, whose close shuts every Ardia tab panel', async () => {
  const { closed } = fakeBrowser();
  openPanels.clear();
  const messages = [];
  const first = registerPanel({ postMessage: (message) => messages.push([21, message.type]) }, { tab: 21, windowId: 1, embedded: false });
  registerPanel({ postMessage: (message) => messages.push([22, message.type]) }, { tab: 22, windowId: 1, embedded: false });
  closeRegisteredPanel(first);
  await settle();
  openPanels.clear();
  assert.deepEqual(closed, []);
  assert.deepEqual(messages, [[21, 'close']]);
});

test('a window lists only its own tabs with a panel, whether listed, registered or opening', async () => {
  fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=31', 'chrome-extension://id/panel.html?tab=32', 'about:blank'], windows: { 31: 5, 32: 2 } });
  openPanels.clear();
  registerPanel({ postMessage: () => {} }, { tab: 33, windowId: 5, embedded: false });
  registerPanel({ postMessage: () => {} }, { tab: 35, windowId: 5, embedded: true });
  await trackOpen({ id: 37, windowId: 5 }, Promise.resolve());
  await trackOpen({ id: 39, windowId: 2 }, Promise.resolve());
  const tabs = await windowPanelTabs(5);
  dropPending('tab:37');
  dropPending('tab:39');
  openPanels.clear();
  assert.deepEqual([...tabs].sort(), [31, 33, 37]);
});

test('an open asked for moments ago counts as a panel of its window until it is cancelled', async () => {
  fakeBrowser();
  await trackOpen({ id: 41, windowId: 6 }, Promise.resolve());
  flipPending('tab:41');
  const cancelled = await windowPanelTabs(6);
  dropPending('tab:41');
  noteOpen(43, 6);
  const returning = await windowPanelTabs(6);
  assert.deepEqual([...cancelled], []);
  assert.deepEqual([...returning], [43]);
});

test('a document closed on request no longer counts as a panel of its window, since Ardia only hides it', async () => {
  fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=45'], windows: { 45: 7 } });
  openPanels.clear();
  const open = registerPanel({ postMessage: () => {} }, { tab: 45, windowId: 7, embedded: false });
  const before = await windowPanelTabs(7);
  closeRegisteredPanel(open);
  const after = await windowPanelTabs(7);
  openPanels.clear();
  assert.deepEqual([...before], [45]);
  assert.deepEqual([...after], []);
});

test('a refused open stops counting as a panel of its window, so Floating does not enable the tab it fell back from', async () => {
  fakeBrowser();
  const { opening, reject } = refuse();
  const tracked = trackOpen({ id: 47, windowId: 8 }, opening);
  reject();
  await assert.rejects(tracked);
  assert.deepEqual([...await windowPanelTabs(8)], []);
});

test('removing a tab forgets an unfinished open even when the browser never replies', async () => {
  fakeBrowser();
  watchSidePanels();
  await trackOpen({ id: 71, windowId: 1 }, Promise.resolve());
  chrome.tabs.removeTab(71, { windowId: 1 });
  assert.equal(flipPending('tab:71'), false);
});

test('removing a tab only dismisses its own surviving port', async () => {
  const { closed } = fakeBrowser();
  watchSidePanels();
  const messages = [];
  for (const tab of [121, 122]) {
    const port = { postMessage: (message) => messages.push([tab, message.type]) };
    openPanels.set('tab:' + tab, { tab, embedded: false, visible: true, port });
  }
  await chrome.tabs.removeTab(121, { windowId: 1 });
  assert.deepEqual(closed, []);
  assert.deepEqual(messages, [[121, 'close']]);
  assert.deepEqual([...openPanels.keys()], ['tab:122']);
  openPanels.clear();
});

test('removing a tab before the browser answers cannot leave a phantom toggle', async () => {
  fakeBrowser();
  watchSidePanels();
  const opening = Promise.withResolvers();
  const tracked = trackOpen({ id: 131, windowId: 1 }, opening.promise);
  await chrome.tabs.removeTab(131, { windowId: 1 });
  assert.equal(flipPending('tab:131'), false);
  opening.resolve();
  await tracked;
  assert.equal(flipPending('tab:131'), false);
});

test('Floating closes only the requested document on pages that require a native panel', async () => {
  const { closed } = fakeBrowser();
  const messages = [];
  const open = registerPanel({ postMessage: (message) => messages.push(message.type) }, { tab: 171, windowId: 1, embedded: false });
  closeRegisteredPanel(open);
  await settle();
  openPanels.clear();
  assert.deepEqual(closed, []);
  assert.deepEqual(messages, ['close']);
});

test('a reopen before the panel confirms its close keeps the live document toggleable', async () => {
  fakeBrowser();
  const messages = [];
  const open = registerPanel({ postMessage: (message) => messages.push(message) }, { tab: 181, windowId: 1, embedded: false });
  closeRegisteredPanel(open);
  await trackOpen({ id: 181, windowId: 1 }, Promise.resolve());
  confirmPanelClose(open, messages[0].confirm, true);
  const current = shownPanel('tab:181');
  const pending = dropPending('tab:181');
  openPanels.clear();
  assert.deepEqual(messages.map((message) => message.type), ['close']);
  assert.equal(current, open);
  assert.equal(pending, undefined);
});

test('returning from a chat supersedes a pending cancellation for its source', async () => {
  await trackOpen({ id: 191, windowId: 1 }, Promise.resolve());
  assert.equal(flipPending('tab:191'), true);
  noteOpen(191, 1);
  assert.equal(dropPending('tab:191')?.close ?? false, false);
});

test('a cancelled open still closes when it finally connects after the pending timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const opening = Promise.withResolvers();
  const tracked = trackOpen({ id: 201, windowId: 1 }, opening.promise);
  assert.equal(flipPending('tab:201'), true);
  t.mock.timers.tick(3200);
  opening.resolve();
  await tracked;
  assert.equal(dropPending('tab:201')?.close, true);
});

test('a panel that announces its own close counts as closed at once', async () => {
  fakeBrowser();
  const messages = [];
  const open = registerPanel({ postMessage: (message) => messages.push(message.type) }, { tab: 211, windowId: 1, embedded: false });
  closeRegisteredPanel(open, { announced: true });
  const current = shownPanel('tab:211');
  openPanels.clear();
  assert.deepEqual(messages, []);
  assert.equal(current, undefined);
});
