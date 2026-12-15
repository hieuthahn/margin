import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { closeSidePanelEverywhere, dropPending, flipPending, openPanels, trackOpen } from '../src/side-panel-registry.js';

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
    id: 'test', getURL: url, getManifest: () => ({}), getContexts: async () => [],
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

  test('a moved chat protects the actual source window against an old close', async () => {
    tab(11);
    tab(12);
    tab(13);
    const chat = tab(14, 2, 'panel.html?source=11');
    const listing = Promise.withResolvers();
    chrome.runtime.getContexts = () => listing.promise;
    const closing = closeSidePanelEverywhere(12);
    await tick();
    chrome.action.onClicked.dispatch(chat);
    await tick();
    listing.resolve([{ documentUrl: url('panel.html?tab=13') }]);
    await closing;
    chrome.runtime.getContexts = async () => [];
    assert.deepEqual(closed, []);
  });

  function panel (id, documentId) {
    const source = tab(id);
    const messages = [];
    const port = { name: 'margin-panel', sender: { documentId }, onMessage: event(), onDisconnect: event(), postMessage: (message) => messages.push(message.type) };
    chrome.runtime.onConnect.dispatch(port);
    port.onMessage.dispatch({ type: 'panel-ready', tab: id, windowId: 1, embedded: false, visible: true });

    return { source, port, messages };
  }

  test('hiding a document does not acknowledge a refused close', async () => {
    const { source, messages, port } = panel(21);
    const close = Promise.withResolvers();
    chrome.sidePanel.close = () => close.promise;
    chrome.action.onClicked.dispatch(source);
    port.onMessage.dispatch({ type: 'panel-visibility', visible: false });
    close.reject(new Error('refused'));
    await tick();
    openPanels.clear();
    assert.deepEqual(messages, ['close']);
  });

  test('switching away and back does not undo a close still awaiting a response', async () => {
    const { source, messages, port } = panel(22);
    const close = Promise.withResolvers();
    chrome.sidePanel.close = () => close.promise;
    chrome.action.onClicked.dispatch(source);
    for (const visible of [false, true]) {
      port.onMessage.dispatch({ type: 'panel-visibility', visible });
    }
    close.reject(new Error('refused'));
    await tick();
    openPanels.clear();
    assert.deepEqual(messages, ['close']);
  });

  test('a refused old close cannot consume the cancellation of a later open', async () => {
    const { source } = panel(31);
    const close = Promise.withResolvers();
    chrome.sidePanel.close = () => close.promise;
    chrome.action.onClicked.dispatch(source);
    const opening = Promise.withResolvers();
    const tracked = trackOpen(source, opening.promise);
    assert.ok(flipPending('tab:31'));
    close.reject(new Error('refused'));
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
