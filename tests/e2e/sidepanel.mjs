import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { chromium, chromePath, allSitesDir } from './paths.mjs';
import { startMock } from './mock.mjs';
import { launchArdia } from './ardia.mjs';
import { ext } from './harness.mjs';

const COMMAND_LIMIT_MS = 30_000;

/**
 * Reject when the browser leaves a DevTools command unanswered. It also prints a failed check, so a caller that catches the rejection cannot hide it.
 * @param {Promise<any>} answer
 * @param {string} method
 * @param {object} [params]
 * @returns {Promise<any>}
 */
function withinLimit (answer, method, params) {
  let timer;
  const limit = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const message = `DevTools did not answer ${method} ${JSON.stringify(params ?? {}).slice(0, 200)} within ${COMMAND_LIMIT_MS / 1000} s`;
      console.log('FAIL', message);
      reject(new Error(message));
    }, COMMAND_LIMIT_MS);
  });

  return Promise.race([answer, limit]).finally(() => clearTimeout(timer));
}

/**
 * Open a raw DevTools client on the browser, since Playwright cannot see the native side panel's target.
 * @param {string} dir - The browser's user data directory.
 * @returns {Promise<{ send: Function, close: Function }>}
 */
async function connectBrowser (dir) {
  const [debugPort, path] = (await readFile(`${dir}/DevToolsActivePort`, 'utf8')).trim().split('\n');

  return connectSocket(`ws://127.0.0.1:${debugPort}${path}`);
}

/**
 * Open a raw DevTools client on a browser's WebSocket endpoint; calls reject once the socket is closed or an answer takes too long.
 * @param {string} url
 * @returns {Promise<{ send: Function, close: Function }>}
 */
export async function connectSocket (url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('error', () => reject(new Error(`could not connect to ${url}`)));
  });
  let counter = 0;
  const pending = new Map();
  socket.addEventListener('message', (message) => {
    const data = JSON.parse(message.data);
    pending.get(data.id)?.(data);
    pending.delete(data.id);
  });
  socket.addEventListener('close', () => {
    for (const settle of pending.values()) {
      settle({ error: { message: 'the DevTools socket closed' } });
    }
    pending.clear();
  });

  return {
    send: (method, params = {}, sessionId) => withinLimit(new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) {
        reject(new Error('the DevTools socket is closed'));

        return;
      }
      counter += 1;
      pending.set(counter, (data) => (data.error ? reject(new Error(data.error.message)) : resolve(data.result)));
      socket.send(JSON.stringify({ id: counter, method, params, sessionId }));
    }), method, params),
    close: () => socket.close(),
  };
}

/**
 * Launch Chrome with the extension and a DevTools client that reaches the native side panel.
 * @returns {Promise<object>}
 */
export async function launchSidePanel () {
  const server = await startMock();
  const port = server.address().port;
  const dir = await mkdtemp(`${tmpdir()}/margin-sp-`);
  const extensionArgs = [`--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`];
  const ardia = process.env.MARGIN_ARDIA ? await launchArdia(process.env.MARGIN_ARDIA, dir, extensionArgs) : null;
  const context = ardia?.context ?? await chromium.launchPersistentContext(dir, {
    executablePath: chromePath,
    headless: true, locale: 'vi-VN', viewport: { width: 1200, height: 800 },
    args: ['--lang=vi-VN', '--remote-debugging-port=0', ...extensionArgs],
  });
  let [sw] = context.serviceWorkers().filter((worker) => worker.url().includes(ext));
  sw ??= await context.waitForEvent('serviceworker', { predicate: (worker) => worker.url().includes(ext) });
  const browser = ardia ? await connectSocket(ardia.endpoint) : await connectBrowser(dir);
  const helper = await context.newPage();
  await helper.goto(`chrome-extension://${ext}/options.html`);
  const openHelperSession = async () => {
    const session = await context.newCDPSession(helper);

    return { on: session.on.bind(session), send: (method, params) => withinLimit(session.send(method, params), method, params) };
  };
  const helperCdp = await openHelperSession();
  await sw.evaluate(() => {
    globalThis.openCalls = [];
    const open = chrome.sidePanel.open.bind(chrome.sidePanel);
    globalThis.openAsync = open;
    chrome.sidePanel.open = (options) => new Promise((resolve, reject) => {
      globalThis.openCalls.push({ options, resolve, reject });
      chrome.sidePanel.getOptions({ tabId: options.tabId }).then(({ enabled }) => enabled || reject(new Error(`No active side panel for tabId: ${options.tabId}`)));
    });
  });
  const tabIdOf = (needle) => sw.evaluate(async (match) => (await chrome.tabs.query({})).find((tab) => (tab.url ?? '').includes(match))?.id, needle);
  const sidePanels = async () => (await browser.send('Target.getTargets')).targetInfos.filter((info) => info.type === 'page' && info.url.startsWith(`chrome-extension://${ext}/panel.html`) && !info.url.includes('embedded'));
  const sidePanelFor = async (tabId) => (await sidePanels()).find((info) => new URL(info.url).searchParams.get('tab') === String(tabId));
  const waitFor = async (check, timeout = 6000) => {
    const end = Date.now() + timeout;
    for (;;) {
      const value = await check();
      if (value || Date.now() > end) {
        return value;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  const attach = async (targetId) => (await browser.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  const evalIn = async (sessionId, expression) => (await browser.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result?.value;

  /**
   * Replay the background's pending sidePanel.open through a real gesture, since only a page can hold one; only the overlay-mode path on a page that cannot host the overlay still calls it.
   * @param {number} [index]
   * @param {{ clickAfter?: number }} [flags] clickAfter dispatches a toolbar click on that tab right after the open resolves, before the panel can connect
   */
  const grantOpen = async (index = 0, { clickAfter } = {}) => {
    await waitFor(() => sw.evaluate((i) => globalThis.openCalls.length > i, index));
    const options = await sw.evaluate((i) => globalThis.openCalls[i].options, index);
    await helperCdp.send('Runtime.evaluate', { expression: `chrome.sidePanel.open(${JSON.stringify(options)})`, userGesture: true, awaitPromise: true });
    await sw.evaluate(async ([i, tabId]) => {
      globalThis.openCalls[i].resolve();
      if (tabId !== null) {
        await Promise.resolve();
        chrome.action.onClicked.dispatch(await chrome.tabs.get(tabId));
      }
    }, [index, clickAfter ?? null]);

    return options;
  };
  const panelState = (tabId) => helperCdp.send('Runtime.evaluate', { expression: `Promise.all([chrome.sidePanel.getOptions({ tabId: ${tabId} }), chrome.sidePanel.getPanelBehavior()]).then(([options, behavior]) => ({ ...options, openOnClick: behavior.openPanelOnActionClick }))`, awaitPromise: true, returnByValue: true }).then((reply) => reply.result.value);

  const staleTabs = async (tabId) => {
    const others = await sw.evaluate(async (id) => (await chrome.tabs.query({ windowId: (await chrome.tabs.get(id)).windowId })).map((tab) => tab.id).filter((other) => other !== id), tabId);
    const stale = await Promise.all(others.map(async (other) => (await panelState(other)).enabled && !(await sidePanelFor(other))));

    return stale.some(Boolean);
  };

  /**
   * Stand in for the browser's own toolbar click, which automation cannot press: open the tab's panel from a real gesture.
   * It first waits until the worker has disabled the tabs left behind, because Chrome closes a shown panel when a background tab is disabled.
   * @param {number} tabId
   */
  const nativeOpen = async (tabId) => {
    if (!await waitFor(async () => !(await staleTabs(tabId)), 15000)) {
      throw new Error('the worker left the side panel of another tab enabled for 15 s');
    }

    return helperCdp.send('Runtime.evaluate', { expression: `chrome.sidePanel.open({ tabId: ${tabId} })`, userGesture: true, awaitPromise: true });
  };
  const stopWorker = async () => {
    const workerCdp = await openHelperSession();
    const stopped = new Promise((resolve) => {
      workerCdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => versions.some((version) => version.runningStatus === 'stopped') && resolve(true));
      setTimeout(resolve, 6000, false);
    });
    await workerCdp.send('ServiceWorker.enable');
    await workerCdp.send('ServiceWorker.stopAllWorkers');

    return stopped;
  };
  const clickIn = async (sessionId, selector) => {
    const { x, y } = JSON.parse(await evalIn(sessionId, `JSON.stringify((() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })())`));
    for (const type of ['mousePressed', 'mouseReleased']) {
      await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId);
    }
  };
  const toggle = (tabId) => sw.evaluate(async (id) => { chrome.action.onClicked.dispatch(await chrome.tabs.get(id)); }, tabId);
  const isReady = (sessionId) => evalIn(sessionId, "Boolean(document.getElementById('more-chip')?.title)").catch(() => false);
  const panelReady = (sessionId) => waitFor(() => isReady(sessionId), 15000);

  /**
   * Press Alt+M in a side panel once it listens for keys. The key-down closes the panel, so no key-up follows: Chrome rejects one for a closed panel.
   * @param {string} sessionId
   */
  const closeByShortcut = async (sessionId) => {
    if (!await panelReady(sessionId)) {
      throw new Error('the side panel was not ready for the shortcut within 15 s');
    }
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'm', code: 'KeyM', windowsVirtualKeyCode: 77, modifiers: 1 }, sessionId);
  };
  const close = async () => {
    browser.close();
    await (ardia ? ardia.close() : context.close());
    server.close();
  };

  return { context, sw, server, port, browser, helper, tabIdOf, sidePanels, sidePanelFor, waitFor, attach, evalIn, clickIn, grantOpen, nativeOpen, panelState, stopWorker, toggle, panelReady, closeByShortcut, close };
}
