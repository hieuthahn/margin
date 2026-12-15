import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeRegisteredPanel, noteOpen, registerPanel, shownPanel, closeSidePanelEverywhere, flipPending, openPanels, panelKey, trackOpen, watchSidePanels, dropPending } from '../src/side-panel-registry.js';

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
      onOpened: { addListener: (listener) => { chrome.sidePanel.reportOpen = listener; } },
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

test('a browser reopen during a close wins even without a toolbar click', async () => {
  const { closed } = fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=82'] });
  watchSidePanels(() => true);
  const closing = closeSidePanelEverywhere(81);
  await chrome.sidePanel.reportOpen({ windowId: 1, tabId: 82 });
  await closing;
  assert.deepEqual(closed, []);
});

test('an own close reported before the source lookup finishes runs once and consumes its mark', async () => {
  const { closed, session } = fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=92'] });
  watchSidePanels(() => true);
  const closing = closeSidePanelEverywhere(91);
  await chrome.sidePanel.reportClose({ tabId: 91, windowId: 1 });
  await closing;
  assert.deepEqual(closed, [92]);
  assert.deepEqual(session.sidePanelOwnCloses, [92]);
});

test('a native close reads the tab before the user switches and stays in its window', async () => {
  const { closed } = fakeBrowser({ listed: [102, 103].map((id) => 'chrome-extension://id/panel.html?tab=' + id) });
  watchSidePanels(() => true);
  let active = true;
  chrome.tabs.get = async (id) => ({ id, windowId: id === 103 ? 2 : 1, active, discarded: id === 102 });
  const closing = chrome.sidePanel.reportClose({ tabId: 101, windowId: 1 });
  active = false;
  await closing;
  assert.deepEqual(closed, [102]);
});

test('a cold worker waits for the saved mode before propagating a native close', async () => {
  const { closed, session } = fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=112'] });
  const mode = Promise.withResolvers();
  watchSidePanels(() => mode.promise);
  const closing = chrome.sidePanel.reportClose({ tabId: 111, windowId: 1 });
  await settle();
  mode.resolve(false);
  await closing;
  assert.deepEqual(closed, []);
  assert.deepEqual(session, {});
});

test('a rejected close for a removed tab only dismisses its own surviving port', async () => {
  const { closed } = fakeBrowser({ refuse: [121] });
  watchSidePanels(() => true);
  const messages = [];
  for (const tab of [121, 122]) {
    const port = { postMessage: (message) => messages.push([tab, message.type]) };
    openPanels.set('tab:' + tab, { tab, embedded: false, visible: true, port });
  }
  await chrome.tabs.removeTab(121, { windowId: 1 });
  assert.deepEqual(closed, [121]);
  assert.deepEqual(messages, [[121, 'close']]);
  assert.deepEqual([...openPanels.keys()], ['tab:122']);
  openPanels.clear();
});

test('removing a tab before the browser answers cannot leave a phantom toggle', async () => {
  fakeBrowser();
  watchSidePanels(() => true);
  const opening = Promise.withResolvers();
  const tracked = trackOpen({ id: 131, windowId: 1 }, opening.promise);
  await chrome.tabs.removeTab(131, { windowId: 1 });
  assert.equal(flipPending('tab:131'), false);
  opening.resolve();
  await tracked;
  assert.equal(flipPending('tab:131'), false);
});

test('a new open during the session write leaves a sibling open and unmarked', async () => {
  const { closed, session } = fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=142'] });
  const writing = Promise.withResolvers();
  const saved = Promise.withResolvers();
  chrome.storage.session.set = async (values) => {
    if (values.sidePanelOwnCloses.includes(142)) {
      writing.resolve();
      await saved.promise;
    }
    Object.assign(session, values);
  };
  const closing = closeSidePanelEverywhere(141);
  await writing.promise;
  await trackOpen({ id: 142, windowId: 1 }, Promise.resolve());
  saved.resolve();
  await closing;
  dropPending('tab:142');
  assert.deepEqual(closed, []);
  assert.deepEqual(session.sidePanelOwnCloses, [141]);
});

test('a newer open protects the whole Ardia window, even when the close targets an older sibling', async () => {
  const { closed } = fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=152'] });
  const closing = closeSidePanelEverywhere(151);
  await trackOpen({ id: 153, windowId: 1 }, Promise.resolve());
  await closing;
  dropPending('tab:153');
  assert.deepEqual(closed, []);
});

test('an open in another window does not cancel a requested close', async () => {
  const { closed } = fakeBrowser({ listed: ['chrome-extension://id/panel.html?tab=162'] });
  const closing = closeSidePanelEverywhere(161);
  await trackOpen({ id: 163, windowId: 2 }, Promise.resolve());
  await closing;
  dropPending('tab:163');
  assert.deepEqual(closed, [162]);
});

test('Floating closes only the requested document on pages that require a native panel', async () => {
  const { closed } = fakeBrowser();
  const messages = [];
  const open = registerPanel({ postMessage: (message) => messages.push(message.type) }, { tab: 171, windowId: 1, embedded: false });
  closeRegisteredPanel(open, () => false);
  await settle();
  openPanels.clear();
  assert.deepEqual(closed, []);
  assert.deepEqual(messages, ['close']);
});

test('a refused close after a reopen keeps the live document toggleable', async () => {
  fakeBrowser();
  const closing = Promise.withResolvers();
  chrome.sidePanel.close = () => closing.promise;
  const messages = [];
  const open = registerPanel({ postMessage: (message) => messages.push(message.type) }, { tab: 181, windowId: 1, embedded: false });
  closeRegisteredPanel(open, () => true);
  await trackOpen({ id: 181, windowId: 1 }, Promise.resolve());
  closing.reject(new Error('refused'));
  await settle();
  const current = shownPanel('tab:181');
  const pending = dropPending('tab:181');
  openPanels.clear();
  assert.deepEqual(messages, []);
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

test('a late rejection cannot reverse a newer close of the same live document', async () => {
  fakeBrowser();
  const closing = Promise.withResolvers();
  chrome.sidePanel.close = () => closing.promise;
  const messages = [];
  const open = registerPanel({ postMessage: (message) => messages.push(message.type) }, { tab: 211, windowId: 1, embedded: false });
  closeRegisteredPanel(open, () => true);
  noteOpen(211, 1);
  open.visible = true;
  closeRegisteredPanel(open, () => true, { announced: true });
  closing.reject(new Error('refused'));
  await settle();
  const current = shownPanel('tab:211');
  openPanels.clear();
  assert.deepEqual(messages, []);
  assert.equal(current, undefined);
});
