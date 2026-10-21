import { FRAME_API, FRAME_EVENTS_PORT, NATIVE_RELAY_PORT } from './frame-protocol.js';
import { PAGE_SCRIPTS } from './page-scripts.js';

const scriptNames = new Map(Object.entries(PAGE_SCRIPTS).map(([name, func]) => [func, name]));
const relayedEvents = new Map();
let eventsPort = null;
let nativeGranted = false;

/**
 * Ask the background to make one API call this frame cannot make itself.
 * @param {string} path
 * @param {...unknown} args
 * @returns {Promise<any>}
 */
async function relay (path, ...args) {
  const reply = await chrome.runtime.sendMessage({ type: FRAME_API, path, args });
  if (reply?.error) {
    throw new Error(reply.error);
  }

  return reply?.value;
}

/**
 * Keep one port open for the tab events the background forwards, reopening it if the background restarts.
 */
function openEventsPort () {
  if (eventsPort || !chrome.runtime?.id) {
    return;
  }
  eventsPort = chrome.runtime.connect({ name: FRAME_EVENTS_PORT });
  eventsPort.onMessage.addListener(({ event, args }) => {
    for (const listener of relayedEvents.get(event) ?? []) {
      listener(...args);
    }
  });
  eventsPort.onDisconnect.addListener(() => {
    eventsPort = null;
    setTimeout(openEventsPort, 1000);
  });
}

/**
 * Build an event whose listeners hear what the background forwards under this name.
 * @param {string} name
 * @returns {{ addListener: Function, removeListener: Function, hasListener: Function }}
 */
function relayedEvent (name) {
  const listeners = new Set();
  relayedEvents.set(name, listeners);

  return {
    addListener (listener) {
      listeners.add(listener);
      openEventsPort();
    },
    removeListener: (listener) => listeners.delete(listener),
    hasListener: (listener) => listeners.has(listener),
  };
}

/**
 * Build a local event for a stand-in port.
 * @returns {{ listeners: Set<Function>, addListener: Function, removeListener: Function, hasListener: Function }}
 */
function localEvent () {
  const listeners = new Set();

  return {
    listeners,
    addListener: (listener) => listeners.add(listener),
    removeListener: (listener) => listeners.delete(listener),
    hasListener: (listener) => listeners.has(listener),
  };
}

/**
 * Open a native host port through the background, which tells the reason the host closed in port.error.
 * @param {string} host
 * @returns {chrome.runtime.Port}
 */
function connectNative (host) {
  const relayPort = chrome.runtime.connect({ name: NATIVE_RELAY_PORT });
  const onMessage = localEvent();
  const onDisconnect = localEvent();
  const port = {
    name: host,
    error: null,
    onMessage,
    onDisconnect,
    postMessage: (message) => relayPort.postMessage({ message }),
    disconnect: () => relayPort.disconnect(),
  };
  relayPort.onMessage.addListener((envelope) => {
    if ('closed' in envelope) {
      port.error = envelope.closed ? { message: envelope.closed } : null;

      return;
    }
    for (const listener of onMessage.listeners) {
      listener(envelope.message, port);
    }
  });
  relayPort.onDisconnect.addListener(() => {
    for (const listener of onDisconnect.listeners) {
      listener(port);
    }
  });
  relayPort.postMessage({ open: host });

  return port;
}

/**
 * Re-read whether the browser granted native messaging, so connectNative exists only once it did.
 * @returns {Promise<void>}
 */
async function refreshNativeGrant () {
  nativeGranted = await relay('permissions.contains', { permissions: ['nativeMessaging'] }).catch(() => false);
}

/**
 * Make a permission call through the background, then refresh the native messaging grant it may have changed.
 * @param {string} path
 * @param {chrome.permissions.Permissions} permissions
 * @returns {Promise<boolean>}
 */
async function permissionCall (path, permissions) {
  const answer = await relay(path, permissions);
  await refreshNativeGrant();

  return answer;
}

/**
 * Run a script in a tab by naming one of Margin's own page scripts, since a function cannot cross a message.
 * @param {chrome.scripting.ScriptInjection} injection
 * @returns {Promise<Array<chrome.scripting.InjectionResult>>}
 */
function executeScript ({ func, ...injection }) {
  if (func && !scriptNames.has(func)) {
    return Promise.reject(new Error('Margin can run only its own page scripts from inside a page.'));
  }

  return relay('scripting.executeScript', func ? { ...injection, func: scriptNames.get(func) } : injection);
}

/**
 * Add a namespace member to chrome and browser wherever the browser left it out.
 * @param {string} namespace
 * @param {object} members
 */
function fill (namespace, members) {
  for (const root of [globalThis.chrome, globalThis.browser]) {
    if (!root) {
      continue;
    }
    const [head, tail] = namespace.split('.');
    const parent = tail ? root[head] : root;
    const key = tail ?? head;
    if (parent && parent[key] === undefined) {
      Object.defineProperty(parent, key, { value: Object.freeze(members), configurable: true, enumerable: true });
    }
  }
}

/**
 * Give a panel framed into a web page the extension APIs Firefox keeps from such frames, without delaying the page's own scripts.
 */
function installFrameApis () {
  let redirectBase = null;
  relay('frame.hello').then((hello) => {
    redirectBase = hello.redirectBase;
  }, () => {});
  fill('tabs', {
    query: (query) => relay('tabs.query', query),
    get: (tabId) => relay('tabs.get', tabId),
    create: (properties) => relay('tabs.create', properties),
    update: (tabId, properties) => relay('tabs.update', tabId, properties),
    captureVisibleTab: (windowId, options) => relay('tabs.captureVisibleTab', windowId, options),
    onActivated: relayedEvent('tabs.onActivated'),
    onUpdated: relayedEvent('tabs.onUpdated'),
    onRemoved: relayedEvent('tabs.onRemoved'),
  });
  fill('windows', { WINDOW_ID_CURRENT: -2, getCurrent: () => relay('windows.getCurrent') });
  fill('scripting', { executeScript });
  fill('tabGroups', { query: (query) => relay('tabGroups.query', query) });
  fill('storage.session', {
    get: (keys) => relay('storage.session.get', keys ?? null),
    set: (items) => relay('storage.session.set', items),
    remove: (keys) => relay('storage.session.remove', keys),
  });
  fill('permissions', {
    contains: (permissions) => permissionCall('permissions.contains', permissions),
    request: (permissions) => permissionCall('permissions.request', permissions),
    remove: (permissions) => permissionCall('permissions.remove', permissions),
  });
  fill('commands', {
    getAll: () => relay('commands.getAll'),
    ...(globalThis.browser ? { update: (detail) => relay('commands.update', detail) } : {}),
  });
  fill('identity', {
    getRedirectURL: (path = '') => (redirectBase ? new URL(path, redirectBase).href : undefined),
    launchWebAuthFlow: (details) => relay('identity.launchWebAuthFlow', details),
  });
  refreshNativeGrant();
  // Firefox adds its own connectNative to the frame once the permission is granted, then refuses every call from a page frame.
  for (const runtime of new Set([chrome.runtime, globalThis.browser?.runtime].filter(Boolean))) {
    Object.defineProperty(runtime, 'connectNative', { get: () => (nativeGranted ? connectNative : undefined), configurable: true });
  }
}

if (typeof chrome.tabs === 'undefined') {
  installFrameApis();
}
