import assert from 'node:assert/strict';
import { afterEach, before, describe, test } from 'node:test';
import { dropPending, flipPending, openPanels, trackOpen } from '../src/side-panel-registry.js';

function event () {
  const listeners = new Set();

  return {
    addListener: (listener) => listeners.add(listener),
    removeListener: (listener) => listeners.delete(listener),
    dispatch: (...args) => listeners.forEach((listener) => listener(...args)),
  };
}

const mode = Promise.withResolvers();
const tabs = new Map();
const saved = {};
const closed = [];
const selected = [];
const pings = [];
const tick = () => new Promise((resolve) => setImmediate(resolve));
const url = (path) => 'chrome-extension://test/' + path;
const tab = (id, windowId = 1, path = 'options.html') => {
  const value = { id, windowId, active: true, url: url(path) };
  tabs.set(id, value);

  return value;
};
globalThis.chrome = {
  action: { onClicked: event() },
  commands: { onCommand: event() },
  storage: {
    onChanged: event(),
    local: { get: async (key) => key === 'sidebarMode' ? mode.promise : {}, set: async () => {} },
    session: { get: async () => saved, set: async (values) => Object.assign(saved, values) },
  },
  runtime: {
    id: 'test', getURL: url, getManifest: () => ({}), getContexts: async () => [], getPlatformInfo: async () => { pings.push(Date.now()); },
    onConnect: event(), onMessage: event(), onInstalled: event(), onStartup: event(),
  },
  windows: { onRemoved: event() },
  tabs: {
    onCreated: event(), onActivated: event(), onUpdated: event(), onRemoved: event(),
    query: async () => [], get: async (id) => ({ ...tabs.get(id) }),
    update: async (id) => {
      selected.push(id);
      const target = tabs.get(id);
      for (const other of tabs.values()) {
        if (other.windowId === target.windowId) {
          other.active = other.id === id;
        }
      }

      return target;
    },
    remove: async (id) => tabs.delete(id),
  },
  sidePanel: {
    onOpened: event(), onClosed: event(), setPanelBehavior: async () => {}, setOptions: async () => {},
    getOptions: async () => ({}), open: async () => {}, close: async ({ tabId }) => closed.push(tabId),
  },
};
globalThis.BroadcastChannel = undefined;
await import('../src/background.js');

test('a cold return does not activate the source after leaving the chat', async () => {
  tab(1);
  const chat = tab(2, 1, 'panel.html?source=1');
  chrome.action.onClicked.dispatch({ ...chat });
  chat.active = false;
  mode.resolve({ sidebarMode: 'push' });
  await tick();
  assert.deepEqual(selected, []);
  assert.ok(tabs.has(2));
});

describe('running worker', () => {
  before(async () => {
    mode.resolve({ sidebarMode: 'push' });
    await tick();
  });

  afterEach(() => {
    openPanels.clear();
    const idle = { name: 'margin-panel', onMessage: event(), onDisconnect: event(), postMessage: () => {} };
    chrome.runtime.onConnect.dispatch(idle);
    idle.onDisconnect.dispatch();
  });

  function panel (id, documentId) {
    const source = tab(id);
    const messages = [];
    const port = { name: 'margin-panel', sender: { documentId }, onMessage: event(), onDisconnect: event(), postMessage: (message) => messages.push(message.type) };
    chrome.runtime.onConnect.dispatch(port);
    port.onMessage.dispatch({ type: 'panel-ready', tab: id, windowId: 1, embedded: false, visible: true });

    return { source, port, messages };
  }

  test('an open side panel keeps the worker awake until it disconnects', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const { port } = panel(15);
    t.mock.timers.tick(25000);
    const awake = pings.length;
    port.onDisconnect.dispatch();
    t.mock.timers.tick(50000);
    openPanels.clear();
    assert.equal(awake, 1);
    assert.equal(pings.length, 1);
  });

  /**
   * Make the browser stand-in answer from the tab map, record setOptions, and put both back after the test.
   * @param {import('node:test').TestContext} t
   * @param {(tabId: number) => Promise<object>} [readOptions]
   * @returns {Array<[number, boolean]>}
   */
  function trackOptions (t, readOptions = async () => ({})) {
    const changes = [];
    const saved = { query: chrome.tabs.query, setOptions: chrome.sidePanel.setOptions, getOptions: chrome.sidePanel.getOptions };
    chrome.tabs.query = async ({ windowId, active }) => [...tabs.values()].filter((tab) => (windowId === undefined || tab.windowId === windowId) && (active === undefined || tab.active === active)).map((tab) => ({ ...tab }));
    chrome.sidePanel.setOptions = async (options) => changes.push([options.tabId, options.enabled]);
    chrome.sidePanel.getOptions = ({ tabId }) => readOptions(tabId);
    t.after(() => {
      Object.assign(chrome.tabs, { query: saved.query });
      Object.assign(chrome.sidePanel, { setOptions: saved.setOptions, getOptions: saved.getOptions });
      openPanels.clear();
    });

    return changes;
  }

  const enabledPanel = async (tabId) => ({ enabled: true, path: 'panel.html?tab=' + tabId });
  const select = (id) => tabs.forEach((other) => {
    other.active = other.id === id;
  });

  test('a panel closed on request disables its tab at once, so Ardia cannot show the hidden document again', async (t) => {
    const changes = trackOptions(t, enabledPanel);
    panel(101);
    const closing = panel(102);
    select(102);
    closing.port.onMessage.dispatch({ type: 'panel-closing' });
    closing.port.onMessage.dispatch({ type: 'panel-visibility', visible: false });
    await tick();
    await tick();
    assert.deepEqual(changes, [[102, false]]);
  });

  test('a panel closed on request stops keeping the worker awake even while Ardia keeps its port', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    trackOptions(t);
    const { port } = panel(105);
    port.onMessage.dispatch({ type: 'panel-closing' });
    const before = pings.length;
    t.mock.timers.tick(50000);
    assert.equal(pings.length, before);
  });

  test('closing the background tab that held the last panel enables the active tab for a cold click', async (t) => {
    const changes = trackOptions(t);
    const { port } = panel(111);
    tab(112);
    select(112);
    tabs.delete(111);
    chrome.tabs.onRemoved.dispatch(111, { windowId: 1, isWindowClosing: false });
    port.onDisconnect.dispatch();
    for (let i = 0; i < 4; i += 1) {
      await tick();
    }
    assert.deepEqual(changes, [[112, true]]);
  });

  test('a tab switch sync that read the panels before an open cannot disable the panel just opened', async (t) => {
    const held = Promise.withResolvers();
    const changes = trackOptions(t, (tabId) => tabId === 122 ? held.promise : enabledPanel(tabId));
    panel(121);
    const target = tab(122);
    select(122);
    chrome.tabs.onActivated.dispatch({ tabId: 122, windowId: 1 });
    await tick();
    await tick();
    chrome.action.onClicked.dispatch({ ...target });
    held.resolve(await enabledPanel(122));
    for (let i = 0; i < 4; i += 1) {
      await tick();
    }
    dropPending('tab:122');
    assert.deepEqual(changes.filter(([id]) => id === 122), [[122, true]]);
  });

  test('a tab switch sync whose tab list arrives after an open cannot disable the panel just opened', async (t) => {
    const changes = trackOptions(t, enabledPanel);
    const listed = chrome.tabs.query;
    const held = Promise.withResolvers();
    let first = true;
    chrome.tabs.query = async (query) => {
      if (first && query.active === undefined) {
        first = false;
        await held.promise;
      }

      return listed(query);
    };
    panel(131);
    const target = tab(132);
    select(132);
    chrome.tabs.onActivated.dispatch({ tabId: 132, windowId: 1 });
    await tick();
    chrome.action.onClicked.dispatch({ ...target });
    held.resolve();
    for (let i = 0; i < 6; i += 1) {
      await tick();
    }
    dropPending('tab:132');
    assert.deepEqual(changes.filter(([id]) => id === 132), [[132, true]]);
  });

  test('a panel Ardia shows again after a close keeps the worker awake', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    trackOptions(t);
    const { port } = panel(135);
    port.onMessage.dispatch({ type: 'panel-closing' });
    port.onMessage.dispatch({ type: 'panel-visibility', visible: true });
    const before = pings.length;
    t.mock.timers.tick(25000);
    assert.equal(pings.length, before + 1);
  });

  test('hiding a document does not acknowledge a close still awaiting its panel', async () => {
    const { source, messages, port } = panel(21);
    chrome.action.onClicked.dispatch(source);
    port.onMessage.dispatch({ type: 'panel-visibility', visible: false });
    await tick();
    openPanels.clear();
    assert.deepEqual(messages, ['close']);
  });

  test('switching away and back does not undo a close still awaiting a response', async () => {
    const { source, messages, port } = panel(22);
    chrome.action.onClicked.dispatch(source);
    for (const visible of [false, true]) {
      port.onMessage.dispatch({ type: 'panel-visibility', visible });
    }
    await tick();
    openPanels.clear();
    assert.deepEqual(messages, ['close']);
  });

  test('an old close cannot consume the cancellation of a later open', async () => {
    const { source } = panel(31);
    chrome.action.onClicked.dispatch(source);
    const opening = Promise.withResolvers();
    const tracked = trackOpen(source, opening.promise);
    assert.ok(flipPending('tab:31'));
    await tick();
    opening.resolve();
    await tracked;
    const replacement = panel(31);
    await tick();
    openPanels.clear();
    assert.deepEqual(replacement.messages, ['close']);
  });

  test('a resolved cancellation without a document cannot dismiss a new browser open', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    await trackOpen(tab(41), Promise.resolve());
    assert.ok(flipPending('tab:41'));
    t.mock.timers.tick(3100);
    await tick();
    chrome.sidePanel.onOpened.dispatch({ windowId: 1, tabId: 41 });
    const { messages } = panel(41);
    await tick();
    openPanels.clear();
    assert.deepEqual(messages, []);
  });

  test('a slow document already listed at cancellation stays cancelled', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    chrome.runtime.getContexts = async () => [{ documentUrl: url('panel.html?tab=51'), documentId: 'slow' }];
    await trackOpen(tab(51), Promise.resolve());
    assert.ok(flipPending('tab:51'));
    t.mock.timers.tick(3200);
    await tick();
    assert.equal(dropPending('tab:51')?.close, true);
  });

  for (const documentId of ['slow', 'replacement']) {
    test('only the original slow document can consume its cancellation, received ' + documentId, async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      chrome.runtime.getContexts = async () => [{ documentUrl: url('panel.html?tab=52'), documentId: 'slow' }];
      await trackOpen(tab(52), Promise.resolve());
      assert.ok(flipPending('tab:52'));
      t.mock.timers.tick(3200);
      await tick();
      const { messages } = panel(52, documentId);
      await tick();
      openPanels.clear();
      chrome.runtime.getContexts = async () => [];
      assert.deepEqual(messages, documentId === 'slow' ? ['close'] : []);
    });
  }

  test('activation with no site access cannot disable a native Floating return', async () => {
    chrome.storage.onChanged.dispatch({ sidebarMode: { newValue: 'overlay' } }, 'local');
    const source = tab(61);
    delete source.url;
    const chat = tab(62, 1, 'panel.html?source=61');
    const changes = [];
    chrome.sidePanel.setOptions = async (options) => changes.push(options.enabled);
    chrome.sidePanel.getOptions = async () => ({ enabled: true, path: 'panel.html?tab=61' });
    chrome.action.onClicked.dispatch(chat);
    await tick();
    chrome.tabs.onActivated.dispatch({ tabId: 61, windowId: 1 });
    await tick();
    assert.deepEqual(changes, [true]);
  });

  test('a delayed disconnect check cannot disable a later return to a source without site access', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    chrome.storage.onChanged.dispatch({ sidebarMode: { newValue: 'overlay' } }, 'local');
    const { source, port } = panel(71);
    delete source.url;
    const chat = tab(72, 1, 'panel.html?source=71');
    const changes = [];
    chrome.sidePanel.setOptions = async (options) => changes.push(options.enabled);
    chrome.sidePanel.getOptions = async () => ({ enabled: true, path: 'panel.html?tab=71' });
    const opening = Promise.withResolvers();
    chrome.sidePanel.open = () => opening.promise;
    port.onDisconnect.dispatch();
    chrome.action.onClicked.dispatch(chat);
    await tick();
    t.mock.timers.tick(1600);
    await tick();
    opening.resolve();
    await tick();
    assert.deepEqual(changes, [true]);
  });
});
