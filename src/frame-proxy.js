import { FRAME_API, FRAME_EVENTS_PORT, GRANT_RESULT, GRANT_SPEC, NATIVE_RELAY_PORT, STORAGE_LOCK_PORT } from './frame-protocol.js';
import { PAGE_SCRIPT_FILES, PAGE_SCRIPTS } from './page-scripts.js';

const NATIVE_HOST = 'dev.margin.host';
const GRANT_PAGE = 'grant.html';
const eventPorts = new Set();
const pendingGrants = new Map();
const lockQueues = new Map();

/**
 * Tell whether a message comes from one of Margin's own pages, never from a content script or another extension.
 * @param {chrome.runtime.MessageSender | undefined} sender
 * @param {string} [page]
 * @returns {boolean}
 */
function fromOwnPage (sender, page = '') {
  return sender?.id === chrome.runtime.id && (sender.url ?? '').startsWith(chrome.runtime.getURL(page));
}

/**
 * Return the window that holds the frame, so "current window" means the window the person is looking at.
 * @param {chrome.runtime.MessageSender} sender
 * @returns {number | undefined}
 */
function windowOf (sender) {
  return sender.tab?.windowId;
}

/**
 * Point a tab query at the frame's own window instead of the last focused one.
 * @param {chrome.tabs.QueryInfo} query
 * @param {chrome.runtime.MessageSender} sender
 * @returns {chrome.tabs.QueryInfo}
 */
function inFrameWindow (query = {}, sender) {
  const windowId = windowOf(sender);
  if (windowId === undefined || !(query.currentWindow || query.windowId === -2)) {
    return query;
  }
  const { currentWindow, ...rest } = query;

  return { ...rest, windowId };
}

/**
 * Turn a named page script back into the function to inject, refusing any other script or file.
 * @param {{ func?: string, files?: Array<string> }} injection
 * @returns {chrome.scripting.ScriptInjection}
 */
function resolveInjection ({ func, files, ...injection }) {
  if (func !== undefined) {
    if (!Object.hasOwn(PAGE_SCRIPTS, func)) {
      throw new Error(`Margin has no page script named ${func}.`);
    }

    return { ...injection, func: PAGE_SCRIPTS[func] };
  }
  if (!files?.length || !files.every((file) => PAGE_SCRIPT_FILES.includes(file))) {
    throw new Error('Margin injects only its own page scripts.');
  }

  return { ...injection, files };
}

/**
 * Keep a permission request to plain lists of origins and permission names.
 * @param {chrome.permissions.Permissions} spec
 * @returns {chrome.permissions.Permissions}
 */
function cleanPermissions (spec) {
  const strings = (list) => (Array.isArray(list) ? list.filter((item) => typeof item === 'string') : []);

  return { origins: strings(spec?.origins), permissions: strings(spec?.permissions) };
}

/**
 * Ask for permissions in a small Margin window, since the browser grants them only on a click in a full extension page.
 * @param {chrome.permissions.Permissions} spec
 * @returns {Promise<boolean>}
 */
async function requestInWindow (spec) {
  const permissions = cleanPermissions(spec);
  if (await chrome.permissions.contains(permissions)) {
    return true;
  }
  const id = crypto.randomUUID();
  const opened = await chrome.windows.create({ url: chrome.runtime.getURL(`${GRANT_PAGE}?id=${id}`), type: 'popup', width: 440, height: 340 });

  return new Promise((resolve) => {
    pendingGrants.set(id, { permissions, resolve, windowId: opened.id });
  });
}

/**
 * Settle a pending permission window and close it.
 * @param {string} id
 * @param {boolean} granted
 */
function settleGrant (id, granted) {
  const pending = pendingGrants.get(id);
  if (!pending) {
    return;
  }
  pendingGrants.delete(id);
  pending.resolve(granted);
  chrome.windows.remove(pending.windowId).catch(() => {});
}

const HANDLERS = Object.freeze({
  'frame.hello': () => ({ redirectBase: chrome.identity?.getRedirectURL?.() ?? null }),
  'tabs.query': (sender, query) => chrome.tabs.query(inFrameWindow(query, sender)),
  'tabs.get': (sender, tabId) => chrome.tabs.get(tabId),
  'tabs.create': (sender, properties) => chrome.tabs.create(windowOf(sender) === undefined ? properties : { windowId: windowOf(sender), ...properties }),
  'tabs.update': (sender, tabId, properties) => chrome.tabs.update(tabId, properties),
  'tabs.captureVisibleTab': (sender, windowId, options) => chrome.tabs.captureVisibleTab(windowId ?? windowOf(sender), options),
  'tabGroups.query': (sender, query) => chrome.tabGroups.query(inFrameWindow(query, sender)),
  'windows.getCurrent': (sender) => (windowOf(sender) === undefined ? chrome.windows.getCurrent() : chrome.windows.get(windowOf(sender))),
  'scripting.executeScript': (sender, injection) => chrome.scripting.executeScript(resolveInjection(injection)),
  'storage.session.get': (sender, keys) => chrome.storage.session.get(keys),
  'storage.session.set': (sender, items) => chrome.storage.session.set(items),
  'storage.session.remove': (sender, keys) => chrome.storage.session.remove(keys),
  'permissions.contains': (sender, spec) => chrome.permissions.contains(cleanPermissions(spec)),
  'permissions.remove': (sender, spec) => chrome.permissions.remove(cleanPermissions(spec)),
  'permissions.request': (sender, spec) => requestInWindow(spec),
  'identity.launchWebAuthFlow': (sender, details) => chrome.identity.launchWebAuthFlow(details),
  'commands.getAll': () => chrome.commands.getAll(),
  'commands.update': (sender, detail) => globalThis.browser.commands.update(detail),
});

/**
 * Pipe a frame's port to the native host, sending the host's closing reason before the port closes.
 * @param {chrome.runtime.Port} relayPort
 */
function relayNative (relayPort) {
  let native = null;
  const close = (reason) => {
    try {
      relayPort.postMessage({ closed: reason });
      relayPort.disconnect();
    } catch {
      // noop
    }
  };
  relayPort.onMessage.addListener((envelope) => {
    if (native) {
      native.postMessage(envelope.message);

      return;
    }
    if (envelope?.open !== NATIVE_HOST) {
      close(`Margin talks only to ${NATIVE_HOST}.`);

      return;
    }
    try {
      native = (globalThis.browser?.runtime ?? chrome.runtime).connectNative(NATIVE_HOST);
    } catch (error) {
      close(String(error?.message ?? error));

      return;
    }
    native.onMessage.addListener((message) => relayPort.postMessage({ message }));
    native.onDisconnect.addListener((port) => close(port?.error?.message ?? chrome.runtime.lastError?.message ?? ''));
  });
  relayPort.onDisconnect.addListener(() => native?.disconnect());
}

/**
 * Grant one storage key lock at a time across every panel and window, releasing automatically if the holder disconnects.
 * @param {chrome.runtime.Port} port
 */
function holdStorageLock (port) {
  let heldKey = null;
  let entry = null;
  const release = () => {
    const key = heldKey;
    if (!key || !entry) {
      return;
    }
    const list = lockQueues.get(key);
    const index = list?.indexOf(entry) ?? -1;
    const wasHead = index === 0;
    if (index !== -1) {
      list.splice(index, 1);
    }
    heldKey = null;
    entry = null;
    if (!list || list.length === 0) {
      lockQueues.delete(key);
    } else if (wasHead) {
      list[0].grant();
    }
  };
  port.onMessage.addListener((message) => {
    if (heldKey || typeof message?.key !== 'string' || !message.key) {
      return;
    }
    heldKey = message.key;
    const list = lockQueues.get(heldKey) ?? [];
    lockQueues.set(heldKey, list);
    entry = {
      grant () {
        try {
          port.postMessage({ granted: true });
        } catch {
          release();
        }
      },
    };
    list.push(entry);
    if (list.length === 1) {
      entry.grant();
    }
  });
  port.onDisconnect.addListener(release);
}

/**
 * Forward a tab event to every frame listening for it.
 * @param {string} event
 * @returns {(...args: Array<unknown>) => void}
 */
function forward (event) {
  return (...args) => {
    for (const port of eventPorts) {
      port.postMessage({ event, args });
    }
  };
}

/**
 * Answer the frames that lack extension APIs, as Firefox does for a panel inside a web page.
 */
export function installFrameProxy () {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === GRANT_SPEC && fromOwnPage(sender, GRANT_PAGE)) {
      sendResponse(pendingGrants.get(message.id)?.permissions ?? null);

      return false;
    }
    if (message?.type === GRANT_RESULT && fromOwnPage(sender, GRANT_PAGE)) {
      settleGrant(message.id, message.granted === true);

      return false;
    }
    if (message?.type !== FRAME_API || !fromOwnPage(sender)) {
      return false;
    }
    const handler = Object.hasOwn(HANDLERS, message.path) ? HANDLERS[message.path] : null;
    Promise.resolve()
      .then(() => {
        if (!handler) {
          throw new Error(`Margin does not relay ${message.path}.`);
        }

        return handler(sender, ...(Array.isArray(message.args) ? message.args : []));
      })
      .then((value) => sendResponse({ value }), (error) => sendResponse({ error: String(error?.message ?? error) }));

    return true;
  });
  chrome.runtime.onConnect.addListener((port) => {
    if (!fromOwnPage(port.sender)) {
      return;
    }
    if (port.name === FRAME_EVENTS_PORT) {
      eventPorts.add(port);
      port.onDisconnect.addListener(() => eventPorts.delete(port));
    } else if (port.name === NATIVE_RELAY_PORT) {
      relayNative(port);
    } else if (port.name === STORAGE_LOCK_PORT) {
      holdStorageLock(port);
    }
  });
  chrome.tabs.onActivated.addListener(forward('tabs.onActivated'));
  chrome.tabs.onUpdated.addListener(forward('tabs.onUpdated'));
  chrome.tabs.onRemoved.addListener(forward('tabs.onRemoved'));
  chrome.windows.onRemoved.addListener((windowId) => {
    for (const [id, pending] of pendingGrants) {
      if (pending.windowId === windowId) {
        settleGrant(id, false);
      }
    }
  });
}
