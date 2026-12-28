import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropPending, noteOpen, openPanels, panelKey, registerPanel, touchPanels, trackOpen } from '../src/side-panel-registry.js';
import { createTabPanelSync } from '../src/tab-panel-sync.js';
import { event, tick } from './fake-chrome.mjs';

const fake = { ...chrome, action: { ...chrome.action }, sidePanel: { ...chrome.sidePanel }, tabs: { ...chrome.tabs }, runtime: { ...chrome.runtime } };
const panelPath = (id) => `panel.html?tab=${id}`;
const settled = (changes) => [...changes].sort(([a], [b]) => a - b);
let wakes = 0;

/**
 * Wake a fresh worker over a browser that handles one call at a time, and record what the worker asks of it.
 * @param {import('node:test').TestContext} t
 * @param {{ sidebarMode?: string, tabs: Array<object>, listed?: number[], enabled?: number[], on?: (call: string, count: number, browser: object) => void }} setup
 * @returns {Promise<object>}
 */
async function wake (t, { sidebarMode = 'push', tabs, listed = [], enabled = [], on = () => {} }) {
  const calls = {};
  const changes = [];
  const browser = { tabs, listed: new Set(listed), calls, changes };
  const stored = new Map(enabled.map((id) => [id, { enabled: true, path: panelPath(id) }]));
  let queue = Promise.resolve();
  const answer = (name, reply) => (...args) => {
    queue = queue.then(tick).then(() => {
      calls[name] = (calls[name] ?? 0) + 1;
      const value = reply(...args);
      on(name, calls[name], browser);

      return value;
    });

    return queue;
  };
  const matches = (tab, { windowId, active }) => (windowId === undefined || tab.windowId === windowId) && (active === undefined || tab.active === active);
  globalThis.chrome = {
    ...fake,
    action: { onClicked: event() },
    storage: { ...fake.storage, onChanged: event(), local: { get: async (key) => key === 'sidebarMode' ? { sidebarMode } : {}, set: async () => {} } },
    runtime: {
      ...fake.runtime,
      onConnect: event(),
      getContexts: answer('getContexts', () => [...browser.listed].map((id) => ({ documentUrl: `chrome-extension://test/${panelPath(id)}`, documentId: `doc-${id}` }))),
    },
    tabs: {
      ...fake.tabs, onCreated: event(), onActivated: event(), onUpdated: event(), onRemoved: event(),
      query: answer('query', (filter) => browser.tabs.filter((tab) => matches(tab, filter)).map((tab) => ({ ...tab }))),
      get: async (id) => ({ ...browser.tabs.find((tab) => tab.id === id) }),
    },
    sidePanel: {
      ...fake.sidePanel, onOpened: event(), onClosed: event(),
      getOptions: answer('getOptions', ({ tabId }) => stored.get(tabId) ?? { enabled: false, path: 'panel.html' }),
      setOptions: async (options) => {
        if (options.tabId !== undefined) {
          stored.set(options.tabId, options);
          changes.push([options.tabId, options.enabled]);
        }
      },
      open: async () => {
        throw new Error('No active side panel');
      },
    },
  };
  browser.settle = async () => {
    let seen;
    do {
      seen = queue;
      await seen;
      for (let i = 0; i < 10; i += 1) {
        await tick();
      }
    } while (seen !== queue);
  };
  t.after(() => {
    openPanels.clear();
    tabs.forEach((tab) => dropPending(panelKey(tab.windowId, tab.id)));
  });
  await import(`../src/background.js?wake=${wakes += 1}`);

  return browser;
}

/**
 * Fill a window with web tabs, the last one active.
 * @param {number} windowId
 * @param {number} count
 * @returns {Array<object>}
 */
const windowOf = (windowId, count) => Array.from({ length: count }, (_, index) => ({ id: windowId * 1000 + index, windowId, active: index === count - 1, url: `https://example.com/${windowId}/${index}` }));
const port = () => ({ postMessage: () => {} });
const open = (tab, visible = true) => registerPanel(port(), { tab: tab.id, windowId: tab.windowId, embedded: false, visible });

/**
 * Put a panel in each state a wake can meet: none, shown, hidden, opening, closed and only listed.
 * @param {number} base first window id, unique per test because the registry outlives a wake
 * @returns {{ tabs: Array<object>, listed: number[], enabled: number[], names: Record<string, number> }}
 */
function everyPanelState (base) {
  const [none, shown, hidden, opening, closed, listed] = Array.from({ length: 6 }, (_, index) => windowOf(base + index, 3));
  globalThis.chrome = fake;
  open(shown[2]);
  open(shown[0]);
  open(hidden[2], false);
  trackOpen(opening[2], Promise.resolve());
  open(closed[0]).closed = true;
  const names = {
    none: none[2].id, shown: shown[2].id, shownBehind: shown[0].id, shownStray: shown[1].id, hidden: hidden[2].id,
    opening: opening[2].id, closedActive: closed[2].id, closedBehind: closed[0].id, listedActive: listed[2].id, listedBehind: listed[0].id,
  };

  return {
    tabs: [none, shown, hidden, opening, closed, listed].flat(),
    listed: [names.shown, names.shownBehind, names.hidden, names.closedBehind, names.listedBehind],
    enabled: [names.shown, names.shownStray, names.hidden, names.closedBehind, names.listedActive],
    names,
  };
}

test('a wake in Sidebar mode writes the same options for a panel in any state', async (t) => {
  const { names, ...setup } = everyPanelState(10);
  const browser = await wake(t, setup);
  await browser.settle();
  assert.deepEqual(settled(browser.changes), settled([
    [names.none, true], [names.shownBehind, true], [names.hidden, false], [names.opening, true],
    [names.closedActive, true], [names.listedActive, false], [names.listedBehind, true],
  ]));
});

test('a wake in Floating mode writes the same options for a panel in any state', async (t) => {
  const { names, ...setup } = everyPanelState(20);
  const browser = await wake(t, { ...setup, sidebarMode: 'overlay' });
  await browser.settle();
  assert.deepEqual(settled(browser.changes), settled([
    [names.shownBehind, true], [names.hidden, false], [names.opening, true], [names.listedActive, false], [names.listedBehind, true],
  ]));
});

for (const sidebarMode of ['push', 'overlay']) {
  test(`a wake reads the tabs of each window twice, however many it holds, in ${sidebarMode} mode`, async (t) => {
    const base = sidebarMode === 'push' ? 30 : 33;
    const one = await wake(t, { sidebarMode, tabs: windowOf(base, 100) });
    await one.settle();
    const two = await wake(t, { sidebarMode, tabs: [...windowOf(base + 1, 60), ...windowOf(base + 2, 40)] });
    await two.settle();
    assert.deepEqual([one.calls.query, one.calls.getContexts, one.calls.getOptions], [3, 2, 100]);
    assert.deepEqual([two.calls.query, two.calls.getContexts, two.calls.getOptions], [5, 4, 100]);
  });
}

test('a refused open during the wake reads each window twice more, not once per tab', async (t) => {
  const tabs = windowOf(40, 100);
  const browser = await wake(t, { sidebarMode: 'overlay', tabs, on: (call, count) => call === 'getOptions' && count === 50 && touchPanels() });
  await browser.settle();
  assert.deepEqual([browser.calls.query, browser.calls.getContexts], [5, 4]);
  assert.deepEqual(browser.changes, []);
});

test('a panel that opens during the wake keeps the active tab of its window off, and leaves the other window alone', async (t) => {
  const first = windowOf(50, 40);
  const second = windowOf(51, 40);
  const opened = first[3];
  const browser = await wake(t, { tabs: [...first, ...second], on: (call, count) => call === 'getOptions' && count === 2 && open(opened) });
  await browser.settle();
  assert.deepEqual(settled(browser.changes), [[opened.id, true], [second.at(-1).id, true]]);
  assert.ok(browser.calls.getContexts <= 9, `getContexts ran ${browser.calls.getContexts} times`);
});

test('a panel that closes during the wake frees the active tab of its window', async (t) => {
  const tabs = windowOf(60, 40);
  globalThis.chrome = fake;
  const closing = open(tabs[3]);
  const browser = await wake(t, {
    tabs,
    enabled: [tabs[3].id],
    on: (call, count) => {
      if (call === 'getOptions' && count === 2) {
        closing.closed = true;
        touchPanels();
      }
    },
  });
  await browser.settle();
  assert.deepEqual(settled(browser.changes), [[tabs.at(-1).id, true]]);
  assert.ok(browser.calls.getContexts <= 4, `getContexts ran ${browser.calls.getContexts} times`);
});

test('a tab moved to another window during the wake is judged by the window it moved to', async (t) => {
  const from = windowOf(70, 3);
  const to = windowOf(71, 3);
  globalThis.chrome = fake;
  open(from[0]);
  const browser = await wake(t, {
    tabs: [...from, ...to],
    enabled: [from[0].id],
    on: (call, count, { tabs }) => {
      if (call === 'getOptions' && count === 1) {
        tabs[5].active = false;
        tabs[2].windowId = 71;
        touchPanels();
      }
    },
  });
  await browser.settle();
  assert.deepEqual(browser.changes, [[from[2].id, true]]);
});

test('a panel the browser drops during the wake without telling the worker frees the active tab at once', async (t) => {
  const tabs = windowOf(80, 40);
  const browser = await wake(t, { tabs, listed: [tabs[3].id], on: (call, count, { listed }) => call === 'getContexts' && count === 1 && listed.clear() });
  await browser.settle();
  assert.deepEqual(browser.changes, [[tabs.at(-1).id, true]]);
});

test('a panel the browser drops at any moment of the wake never leaves every tab of its window off', async (t) => {
  let fired = true;
  for (let at = 1; fired; at += 1) {
    const tabs = windowOf(1000 + at, 8);
    let count = 0;
    fired = false;
    const browser = await wake(t, {
      tabs,
      listed: [tabs[3].id],
      on: (call, calls, { listed }) => {
        count += 1;
        if (count === at) {
          fired = true;
          listed.clear();
        }
      },
    });
    await browser.settle();
    assert.equal(browser.changes.length > 0, true, `dropped at call ${at}`);
  }
});

test('an open that expires during the wake frees the active tab at once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const tabs = windowOf(90, 40);
  noteOpen(tabs[3].id, tabs[3].windowId);
  t.mock.timers.tick(2999);
  const browser = await wake(t, { tabs, on: (call, count) => call === 'getOptions' && count === 2 && t.mock.timers.setTime(1_003_001) });
  await browser.settle();
  assert.deepEqual(browser.changes, [[tabs.at(-1).id, true]]);
});

test('a tab switch during the wake enables the tab the user switched to, not the one left', async (t) => {
  const tabs = windowOf(98, 40);
  const [target, left] = [tabs[3], tabs.at(-1)];
  const browser = await wake(t, {
    tabs,
    on: (call, count) => {
      if (call === 'getOptions' && count === 2) {
        left.active = false;
        target.active = true;
        chrome.tabs.onActivated.dispatch({ tabId: target.id, windowId: target.windowId });
      }
    },
  });
  await browser.settle();
  assert.deepEqual(new Map(browser.changes), new Map([[target.id, true]]));
});

test('a panel the browser drops during the wake leaves the hidden panel of the active tab disabled', async (t) => {
  const tabs = windowOf(200, 8);
  const active = tabs.at(-1);
  globalThis.chrome = fake;
  open(active, false);
  const browser = await wake(t, { tabs, listed: [tabs[3].id], enabled: [active.id], on: (call, count, { listed }) => call === 'getContexts' && count === 1 && listed.clear() });
  await browser.settle();
  assert.deepEqual(browser.changes, [[active.id, false]]);
});

for (const left of [1, 10]) {
  test(`a tab switch reads the panels of its window once with ${left} left to disable`, async (t) => {
    const tabs = windowOf(210 + left, 100);
    const browser = await wake(t, { tabs, enabled: tabs.slice(0, left - 1).map((tab) => tab.id) });
    await browser.settle();
    const before = { ...browser.calls };
    tabs.at(-1).active = false;
    tabs[50].active = true;
    chrome.tabs.onActivated.dispatch({ tabId: tabs[50].id, windowId: tabs[50].windowId });
    await browser.settle();
    const [query, getContexts, getOptions] = ['query', 'getContexts', 'getOptions'].map((name) => browser.calls[name] - before[name]);
    assert.deepEqual([query, getContexts, getOptions], [2 + left, 1, 100]);
  });
}

test('Firefox points its sidebar at every tab without reading panels or tabs', async (t) => {
  const pointed = [];
  const browser = await wake(t, { tabs: [] });
  await browser.settle();
  const before = { ...browser.calls };
  const { syncTabs } = createTabPanelSync({
    modeLoaded: Promise.resolve(),
    sidebarAction: { setPanel: async ({ tabId, panel }) => pointed.push([tabId, panel]) },
    panelPath: (tab) => panelPath(tab.id),
    isPushMode: () => true,
    recheckClosed: () => {},
  });
  await syncTabs(windowOf(95, 2), () => ({}));
  await browser.settle();
  assert.deepEqual(pointed, [[95000, panelPath(95000)], [95001, panelPath(95001)]]);
  assert.deepEqual(browser.calls, before);
});
