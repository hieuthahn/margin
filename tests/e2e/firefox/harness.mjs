import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { startMock, log } from '../mock.mjs';
import { contextOf, startSession } from './bidi.mjs';

export { log };
export const BROWSERS = Object.freeze({
  deved: '/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox',
  zen: '/Applications/Zen.app/Contents/MacOS/zen',
});
export const EXT_ID = 'margin@hieuthahn.github.io';
export const UUID = '7a1c0e52-5f3b-4d1e-9c8a-6b2f4e0d9a31';
export const extDir = fileURLToPath(new URL('./.ext', import.meta.url));
export const browserName = process.env.MARGIN_FIREFOX ?? 'deved';
export const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', `[${browserName}]`, label, extra);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Serve a page that frames a token-less panel, whose relay the tests use the way the background trusts Margin's own pages.
 * @returns {Promise<import('node:http').Server>}
 */
function startBootServer () {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>boot</title><iframe src="moz-extension://${UUID}/panel.html?embedded=1&tab=0&token=none"></iframe>`);
  });

  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

/**
 * Open a new tab at a URL and return its context, since Zen hides its first tab from extensions.
 * @param {Function} send
 * @param {string} url
 * @returns {Promise<string>}
 */
async function openTab (send, url) {
  const { context } = await send('browsingContext.create', { type: 'tab' });
  await send('browsingContext.navigate', { context, url, wait: 'complete' });

  return context;
}

/**
 * Find a frame inside a tab whose address passes a test.
 * @param {Function} send
 * @param {string} root
 * @param {(url: string) => boolean} matches
 * @returns {Promise<string | null>}
 */
export async function findFrame (send, root, matches) {
  const { contexts } = await send('browsingContext.getTree', { root });
  const walk = (node) => [node, ...(node.children ?? []).flatMap(walk)];

  return contexts.flatMap(walk).find((node) => matches(node.url))?.context ?? null;
}

/**
 * Start Firefox or Zen with Margin installed and granted, a mock provider, and a page tab ready for the overlay.
 * @param {{ grantNative?: boolean, storage?: object }} [options]
 * @returns {Promise<object>}
 */
export async function setup ({ grantNative = true, storage = {} } = {}) {
  const mock = await startMock();
  const boot = await startBootServer();
  const mockBase = `http://127.0.0.1:${mock.address().port}`;
  const session = await startSession({
    binary: BROWSERS[browserName],
    prefs: { 'extensions.webextensions.uuids': JSON.stringify({ [EXT_ID]: UUID }), 'xpinstall.signatures.required': false },
  });
  const { send } = session;
  await send('webExtension.install', { extensionData: { type: 'path', path: extDir } });
  const { contexts: [chromeWindow] } = await send('browsingContext.getTree', { 'moz:scope': 'chrome' });
  const browserUi = contextOf(send, chromeWindow.context);
  await browserUi.evaluate(async (id, permissions) => {
    const { ExtensionPermissions } = ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
    const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
    await ExtensionPermissions.add(id, { origins: ['<all_urls>'], permissions }, ExtensionParent.GlobalManager.getExtension(id));
  }, EXT_ID, grantNative ? ['nativeMessaging'] : []);

  const page = contextOf(send, await openTab(send, `${mockBase}/page`));
  const bootTab = await openTab(send, `http://127.0.0.1:${boot.address().port}/`);
  const bootFrame = contextOf(send, await (async () => {
    for (let tries = 0; tries < 50; tries += 1) {
      const found = await findFrame(send, bootTab, (url) => url.startsWith(`moz-extension://${UUID}/`));
      if (found) {
        return found;
      }
      await sleep(100);
    }
    throw new Error('the boot frame never loaded');
  })());
  await bootFrame.waitFor(() => typeof browser?.runtime?.sendMessage === 'function');
  await bootFrame.evaluate((base, extra) => browser.storage.local.set({
    providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: ['m-a', 'slow', 'think'] }],
    providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
    providerKeys: { ds: 'k' },
    browserTools: [],
    barExpanded: true,
    shortcutNoticeHidden: true,
    ...extra,
  }), `${mockBase}/v1`, storage);

  const relay = (path, args = []) => bootFrame.evaluate((name, list) => browser.runtime.sendMessage({ type: 'margin:frame-api', path: name, args: list }), path, args);
  const tabOf = async (url) => (await relay('tabs.query', [{}])).value.find((tab) => tab.url === url);
  const pageTab = await tabOf(`${mockBase}/page`);
  await send('browsingContext.activate', { context: page.context });

  /**
   * Open the in-page overlay on the page tab the way the toolbar button does, and return the panel frame.
   * @returns {Promise<object>}
   */
  const openOverlay = async () => {
    const token = `test-${Date.now()}`;
    await relay('storage.session.set', [{ [`panelToken:${token}`]: { tab: pageTab.id, at: Date.now() } }]);
    await relay('scripting.executeScript', [{ target: { tabId: pageTab.id }, func: 'controlOverlay', args: ['open', pageTab.id, token] }]);

    return panelFrame(token);
  };
  const panelFrame = async (token = '') => {
    for (let tries = 0; tries < 80; tries += 1) {
      const found = await findFrame(send, page.context, (url) => url.includes('/panel.html?embedded=1') && url.includes(`token=${token}`) && !url.includes('token=none'));
      if (found) {
        const panel = contextOf(send, found);
        await panel.waitFor(() => Boolean(document.querySelector('.preset')), [], 15000);
        await sleep(600);

        return panel;
      }
      await sleep(100);
    }
    throw new Error('the overlay never framed the panel');
  };
  const clickToolbarButton = () => browserUi.evaluate((id) => {
    const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
    const action = ExtensionParent.apiManager.global.browserActionFor(ExtensionParent.GlobalManager.getExtension(id));
    action.triggerAction(window);

    return 'triggerAction';
  }, EXT_ID);
  const pressShortcut = () => browserUi.evaluate(() => {
    const key = document.getElementById('ext-keyset-id-margin_hieuthahn_github_io')?.querySelector('key');
    key?.doCommand();

    return key ? `${key.getAttribute('modifiers')}+${key.getAttribute('key')}` : '';
  });
  const answerGrantWindow = (allow) => browserUi.evaluate((pressAllow) => {
    const win = [...Services.wm.getEnumerator('navigator:browser')].find((candidate) => candidate.gBrowser.currentURI.spec.includes('/grant.html'));
    if (!win) {
      return 'no grant window';
    }
    if (!pressAllow) {
      win.close();

      return 'closed';
    }
    win.focus();
    const input = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
    input.beginInputTransaction(win, () => {});
    const enter = new win.KeyboardEvent('', { key: 'Enter', code: 'Enter', keyCode: 13 });
    input.keydown(enter);
    input.keyup(enter);

    return 'pressed Allow';
  }, allow);
  const acceptPermissionPrompt = () => browserUi.evaluate(() => {
    for (const win of Services.wm.getEnumerator('navigator:browser')) {
      const prompt = win.PopupNotifications?.panel?.querySelector('popupnotification[popupid="addon-webext-permissions"]');
      if (prompt) {
        prompt.button.click();

        return prompt.button.label;
      }
    }

    return '';
  });
  const overlayState = () => page.evaluate(() => {
    const host = document.querySelector('margin-sidebar');

    return { exists: Boolean(host), open: Boolean(host?.hasAttribute('data-open')) };
  });

  const sidebarState = () => browserUi.evaluate(() => ({
    open: Boolean(SidebarController.isOpen),
    url: SidebarController.isOpen ? SidebarController.browser.contentDocument.getElementById('webext-panels-browser')?.currentURI?.spec ?? '' : '',
  }));
  const waitSidebar = async (open, panelUrl = '') => {
    let state = await sidebarState();
    for (let tries = 0; tries < 60 && !(state.open === open && (!open || !panelUrl || state.url.endsWith(panelUrl))); tries += 1) {
      await sleep(150);
      state = await sidebarState();
    }

    return state;
  };
  /**
   * Run a function inside the open sidebar's panel through a frame script, since BiDi cannot address a sidebar.
   * @param {Function} func receives the panel's document and window
   * @param {...unknown} args
   * @returns {Promise<any>}
   */
  const inSidebar = (func, ...args) => browserUi.evaluate(async (source, list, extId) => {
    const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
    const findView = () => [...ExtensionParent.GlobalManager.getExtension(extId).views].find((candidate) => candidate.viewType === 'sidebar');
    let view = findView();
    for (let tries = 0; tries < 30 && !view; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      view = findView();
    }
    const { messageManager } = view.xulBrowser;
    const channel = `test:${Math.random()}`;
    const reply = new Promise((resolve) => {
      messageManager.addMessageListener(channel, (message) => resolve(message.data));
      setTimeout(() => resolve({ error: 'timeout' }), 8000);
    });
    const script = `(async () => { try { const value = await ((document, window) => (${source})(...${JSON.stringify(list)}))(content.document, content); sendAsyncMessage(${JSON.stringify(channel)}, { value: JSON.stringify(value ?? null) }); } catch (error) { sendAsyncMessage(${JSON.stringify(channel)}, { error: String(error) }); } })()`;
    messageManager.loadFrameScript(`data:application/javascript,${encodeURIComponent(script)}`, false);
    const { value, error } = await reply;
    if (error) {
      throw new Error(error);
    }

    return JSON.parse(value);
  }, func.toString(), args, EXT_ID);
  const clickInSidebar = async (selector) => {
    const spot = await inSidebar((query) => {
      const box = document.querySelector(query).getBoundingClientRect();

      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, selector);
    const origin = await browserUi.evaluate(() => {
      const inner = SidebarController.browser.contentDocument.getElementById('webext-panels-browser');

      return { x: inner.screenX - window.mozInnerScreenX, y: inner.screenY - window.mozInnerScreenY };
    });
    const x = Math.round(origin.x + spot.x);
    const y = Math.round(origin.y + spot.y);
    await send('input.performActions', { context: chromeWindow.context, actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x, y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
    await send('input.releaseActions', { context: chromeWindow.context });
  };

  const pressAltM = async () => {
    await send('input.performActions', { context: chromeWindow.context, actions: [{ type: 'key', id: 'keys', actions: [{ type: 'keyDown', value: '\uE00A' }, { type: 'keyDown', value: 'm' }, { type: 'keyUp', value: 'm' }, { type: 'keyUp', value: '\uE00A' }] }] });
    await send('input.releaseActions', { context: chromeWindow.context });
  };

  return {
    send,
    pressAltM,
    sidebarState,
    waitSidebar,
    inSidebar,
    clickInSidebar,
    version: session.version,
    browserUi,
    page,
    bootFrame,
    relay,
    tabOf,
    pageTab,
    mockBase,
    openOverlay,
    panelFrame,
    clickToolbarButton,
    pressShortcut,
    answerGrantWindow,
    acceptPermissionPrompt,
    overlayState,
    openTab: (url) => openTab(send, url),
    async close () {
      await session.close();
      mock.close();
      boot.close();
    },
  };
}
