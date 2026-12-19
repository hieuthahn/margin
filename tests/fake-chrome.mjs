/**
 * Stand in for the extension APIs the background worker touches, so a test can import it and drive its events.
 * Importing this module installs globalThis.chrome before the worker loads.
 */

export function event () {
  const listeners = new Set();

  return {
    addListener: (listener) => listeners.add(listener),
    removeListener: (listener) => listeners.delete(listener),
    dispatch: (...args) => listeners.forEach((listener) => listener(...args)),
  };
}

export const mode = Promise.withResolvers();
export const tabs = new Map();
export const saved = {};
export const closed = [];
export const selected = [];
export const pings = [];
export const tick = () => new Promise((resolve) => setImmediate(resolve));
export const url = (path) => 'chrome-extension://test/' + path;
export const tab = (id, windowId = 1, path = 'options.html') => {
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
    session: { get: async () => saved, set: async (values) => Object.assign(saved, values), remove: async () => {} },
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
  scripting: { executeScript: async () => [{ result: true }] },
  sidePanel: {
    onOpened: event(), onClosed: event(), setPanelBehavior: async () => {}, setOptions: async () => {},
    getOptions: async () => ({}), open: async () => {}, close: async ({ tabId }) => closed.push(tabId),
  },
};
globalThis.BroadcastChannel = undefined;
