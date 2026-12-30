import { allSitesDir, chromium, chromePath, distDir } from '../paths.mjs';
import { startMock, log } from '../mock.mjs';
import { ext, ok, overlaySource, panelUrl } from '../harness.mjs';
import { nativeHostProfile } from '../native-profile.mjs';

const server = await startMock();
const port = server.address().port;

/**
 * Start Chrome with Margin, stripping from framed Margin pages the APIs Firefox withholds there.
 * @param {string} extPath
 * @param {string} [userDataDir]
 * @returns {Promise<{ context: import('playwright-core').BrowserContext, sw: import('playwright-core').Worker }>}
 */
async function launch (extPath, userDataDir = '') {
  const launched = await chromium.launchPersistentContext(userDataDir, { executablePath: chromePath, headless: true, locale: 'vi-VN', viewport: { width: 900, height: 900 }, args: ['--lang=vi-VN', `--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`] });
  await launched.addInitScript(() => {
    if (location.protocol !== 'chrome-extension:' || window === window.top || !globalThis.chrome?.runtime) {
      return;
    }
    for (const name of ['tabs', 'scripting', 'windows', 'permissions', 'commands', 'identity', 'tabGroups']) {
      Object.defineProperty(chrome, name, { value: undefined, configurable: true });
    }
    Object.defineProperty(chrome.storage, 'session', { value: undefined, configurable: true });
    Object.defineProperty(chrome.runtime, 'connectNative', { value: undefined, configurable: true });
    window.contentFrameLike = true;
  });
  let [worker] = launched.serviceWorkers();
  worker ??= await launched.waitForEvent('serviceworker');
  await worker.evaluate(({ base }) => chrome.storage.local.set({ providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: ['m-a'] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' }, browserTools: [], barExpanded: true }), { base: `http://127.0.0.1:${port}/v1` });

  return { context: launched, sw: worker };
}

/**
 * Frame the panel into a page the way the overlay does, and return the frame.
 * @param {import('playwright-core').Page} host
 * @param {string} src
 * @returns {Promise<import('playwright-core').Frame>}
 */
async function framePanel (host, src) {
  await host.evaluate((url) => {
    const frame = document.createElement('iframe');
    frame.src = url;
    frame.id = 'crest';
    frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
    document.body.append(frame);
  }, src);
  const framed = await (await host.waitForSelector('#crest')).contentFrame();
  await framed.waitForSelector('.preset', { timeout: 10000 }).catch(() => {});

  return framed;
}

const { context, sw } = await launch(allSitesDir, await nativeHostProfile());
const settings = await context.newPage();
await settings.goto(`chrome-extension://${ext}/options.html`);
const ask = (path, args = []) => settings.evaluate(({ path, args }) => chrome.runtime.sendMessage({ type: 'margin:frame-api', path, args }), { path, args });
ok('the relay answers an allowed call from a Margin page', Array.isArray((await ask('tabs.query', [{}])).value));
ok('the relay refuses a call outside its list', /does not relay/.test((await ask('tabs.remove', [1])).error ?? ''));
ok('the relay refuses a page script it does not know', /no page script/.test((await ask('scripting.executeScript', [{ target: { tabId: 1 }, func: 'evil' }])).error ?? ''));
ok('the relay refuses a script file of its own choosing', /only its own/.test((await ask('scripting.executeScript', [{ target: { tabId: 1 }, files: ['evil.js'] }])).error ?? ''));

const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
const pageTab = await sw.evaluate((url) => chrome.tabs.query({ url }).then(([tab]) => tab.id), `http://127.0.0.1:${port}/page`);
const fromContentScript = await sw.evaluate((tabId) => chrome.scripting.executeScript({ target: { tabId }, func: () => chrome.runtime.sendMessage({ type: 'margin:frame-api', path: 'tabs.query', args: [{}] }) }).then(([injection]) => injection.result ?? null), pageTab);
ok('the relay ignores a content script in a web page', fromContentScript === null, JSON.stringify(fromContentScript));

const panel = await framePanel(page, await panelUrl(sw, pageTab));
const stripped = await panel.evaluate(() => Boolean(window.contentFrameLike));
ok('the test frame runs without the APIs Firefox withholds', stripped);
ok('a frame without storage.session still claims its token and starts', Boolean(await panel.$('.preset')));
ok('the stand-in APIs fill what the frame lacked', await panel.evaluate(() => typeof chrome.tabs.query === 'function' && typeof chrome.storage.session.get === 'function' && typeof chrome.scripting.executeScript === 'function' && typeof chrome.runtime.connectNative === 'function'));

const windowId = await panel.evaluate(() => chrome.windows.getCurrent().then((current) => current.id));
const pageWindow = await sw.evaluate((tabId) => chrome.tabs.get(tabId).then((tab) => tab.windowId), pageTab);
ok('the current window is the window that holds the frame', windowId === pageWindow, JSON.stringify({ windowId, pageWindow }));

await panel.fill('#prompt', 'Tóm tắt');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
const sent = JSON.stringify(log.filter((entry) => entry.url.endsWith('/chat/completions')).at(-1)?.json.messages ?? []);
ok('the frame reads the page through the relayed scripting API', sent.includes('Đoạn nội dung số 11'), sent.slice(0, 300));

const heard = panel.evaluate(() => new Promise((resolve) => {
  chrome.tabs.onUpdated.addListener(function onUpdated (tabId, changeInfo) {
    if (changeInfo.status === 'complete') {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(tabId);
    }
  });
}));
await panel.waitForTimeout(300);
const other = await context.newPage();
await other.goto(`http://127.0.0.1:${port}/page`);
ok('tab events reach the frame through the background', typeof await Promise.race([heard, new Promise((resolve) => setTimeout(() => resolve('none'), 5000))]) === 'number');

const pong = await panel.evaluate(() => new Promise((resolve) => {
  const host = chrome.runtime.connectNative('dev.margin.host');
  host.onMessage.addListener((message) => {
    resolve(message?.type ?? 'no type');
    host.disconnect();
  });
  host.onDisconnect.addListener((closed) => resolve(`closed: ${closed.error?.message ?? 'no reason'}`));
  host.postMessage({ type: 'ping' });
}));
ok('the frame talks to the native host through the relay', pong === 'pong', pong);

await panel.click('#open-options');
const settingsFrame = await (await panel.waitForSelector('#settings-frame')).contentFrame();
await settingsFrame.waitForSelector('.settings-pane:not([hidden])', { timeout: 8000 }).catch(() => {});
const nested = await settingsFrame.evaluate(() => ({ stripped: Boolean(window.contentFrameLike), version: document.getElementById('app-version')?.textContent ?? '', shortcut: typeof chrome.commands?.getAll === 'function' }));
ok('settings inside the frame start on the stand-in APIs too', nested.stripped && nested.version.length > 0 && nested.shortcut, JSON.stringify(nested));

const overlayPage = await context.newPage();
await overlayPage.goto(`http://127.0.0.1:${port}/page?overlay`);
await sw.evaluate(`(async () => { ${overlaySource}; const [tab] = await chrome.tabs.query({ url: 'http://127.0.0.1:${port}/page?overlay' }); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); })()`);
const sidebar = await (async () => {
  for (let tries = 0; tries < 50; tries += 1) {
    const found = overlayPage.frames().find((frame) => frame.url().includes('/panel.html'));
    if (found) {
      return found;
    }
    await overlayPage.waitForTimeout(100);
  }
})();
await sidebar.waitForSelector('#mode-switch .dd-trigger');
await sidebar.click('#close-panel');
await overlayPage.waitForFunction(() => !document.querySelector('margin-sidebar').hasAttribute('data-open'), null, { timeout: 5000 }).catch(() => {});
ok('the close button closes the overlay from a frame without the APIs', await overlayPage.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-open')));
await sw.evaluate(`(async () => { ${overlaySource}; const [tab] = await chrome.tabs.query({ url: 'http://127.0.0.1:${port}/page?overlay' }); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); })()`);
await overlayPage.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'), null, { timeout: 5000 }).catch(() => {});
await sidebar.waitForSelector('#mode-switch .dd-trigger');
await sidebar.click('#mode-switch .dd-trigger');
await sidebar.click('#mode-switch .dd-opt:has-text("Sidebar"), #mode-switch .dd-opt:has-text("Thanh bên")');
for (let tries = 0; tries < 50 && (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode !== 'push'; tries += 1) {
  await overlayPage.waitForTimeout(100);
}
ok('the mode switcher reaches the overlay from a frame without the APIs', (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode === 'push');
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await sw.evaluate(`(async () => { ${overlaySource}; const [tab] = await chrome.tabs.query({ url: 'http://127.0.0.1:${port}/page?overlay' }); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); })()`);

await context.close();

const narrow = await launch(distDir);
const narrowPage = await narrow.context.newPage();
await narrowPage.goto(`http://127.0.0.1:${port}/page`);
const narrowTab = await narrow.sw.evaluate(() => chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => tab.id));
const askingPanel = await framePanel(narrowPage, await panelUrl(narrow.sw, narrowTab));
await askingPanel.waitForTimeout(300);
ok('a frame gets no native host port until native messaging is granted', await askingPanel.evaluate(() => chrome.runtime.connectNative === undefined));
const grantOpened = narrow.context.waitForEvent('page', { predicate: (opened) => opened.url().includes('/grant.html'), timeout: 8000 }).catch(() => null);
const granted = askingPanel.evaluate(() => chrome.permissions.request({ origins: ['https://example.org/*'] }));
const grant = await grantOpened;
await grant?.waitForSelector('#grant-list li');
const lines = await grant?.$$eval('#grant-list li', (items) => items.map((item) => item.textContent));
ok('a permission request opens Margin\'s own window that names the site', Boolean(lines?.some((line) => line.includes('example.org'))), JSON.stringify(lines));
await narrow.sw.evaluate(() => {
  globalThis.grantAnswers = [];
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'margin:grant-result') {
      globalThis.grantAnswers.push(message.granted);
    }
  });
});
// The click closes its own window, sometimes before Playwright settles it.
await grant?.click('#grant-cancel').catch((error) => {
  if (!error.message.includes('Target page, context or browser has been closed')) {
    throw error;
  }
});
ok('declining in that window answers the frame with false', await granted === false);
await grant?.waitForEvent('close', { timeout: 5000 }).catch(() => {});
const answers = await narrow.sw.evaluate(() => globalThis.grantAnswers);
ok('the refusal comes from the button, not from a window that closed by itself', answers.length === 1 && answers[0] === false, JSON.stringify(answers));
ok('the permission window closes after the answer', Boolean(grant?.isClosed()));

await narrow.context.close();
server.close();
