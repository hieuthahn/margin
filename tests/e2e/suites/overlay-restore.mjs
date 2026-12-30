import { createServer } from 'node:http';
import { allSitesDir, chromium, chromePath } from '../paths.mjs';
import { ok, overlaySource } from '../harness.mjs';

const SCRIPTS_DONE_MS = 1500;
const WRAP = `const wrapper = document.createElement('div'); wrapper.id = 'wrapper'; wrapper.append(...document.body.childNodes); document.body.append(wrapper);`;
const SCRIPTS = Object.freeze({
  '/plain': '',
  '/write': `setTimeout(() => { document.open(); document.write('<!doctype html><title>Written</title><p>new</p>'); document.write('<img src="/slow.gif">'); document.close(); }, 700)`,
  '/replace': `setTimeout(() => { const root = document.createElement('html'); root.append(document.createElement('body')); document.documentElement.replaceWith(root); }, 700)`,
  '/hydrate': `setTimeout(() => { const body = document.createElement('body'); body.textContent = 'hydrated'; document.body.replaceWith(body); }, 700)`,
  '/swap': `setTimeout(() => { const body = document.createElement('body'); body.innerHTML = '<input id="field" data-new>'; document.body.replaceWith(body); }, 700)`,
  '/wrap': `setTimeout(() => { ${WRAP} }, 700)`,
  '/wrap-on-load': `addEventListener('load', () => { ${WRAP} })`,
  '/wrap-after-load': `addEventListener('load', () => setTimeout(() => { ${WRAP} }, 400))`,
  '/late-text': `document.body.replaceChildren(Object.assign(new Image(), { src: '/slow.gif' })); setTimeout(() => document.body.prepend('Text'), 300)`,
  '/blank': `document.body.replaceChildren(Object.assign(new Image(), { src: '/slow.gif' }))`,
  '/eager': `new MutationObserver((records, observer) => { if (document.querySelector('margin-sidebar')) { observer.disconnect(); const field = document.getElementById('field'); field.focus(); field.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })); } }).observe(document, { subtree: true, childList: true })`,
  '/embed': `addEventListener('DOMContentLoaded', () => { const frame = document.createElement('iframe'); frame.id = 'embed'; frame.src = 'http://localhost:' + location.port + '/quick'; document.body.prepend(frame); })`,
  '/steal': `addEventListener('load', () => document.getElementById('field').focus())`,
});

let mayLoad = Promise.withResolvers();
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/slow.gif') {
    Promise.all([mayLoad.promise, new Promise((resolve) => setTimeout(resolve, SCRIPTS_DONE_MS))]).then(() => res.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' }).end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64')));
  } else if (pathname === '/redirect') {
    res.writeHead(302, { location: '/plain' }).end();
  } else if (pathname === '/stream') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.write('<!doctype html><title>Stream</title><p>first part</p>');
    mayLoad.promise.then(() => res.end('<p>last part</p>'));
  } else {
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Page</title><input id="field"><p>Text</p><script>${SCRIPTS[pathname] ?? ''}</script>${pathname in SCRIPTS ? '<img src="/slow.gif">' : ''}`);
  }
});
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true,
  viewport: { width: 1000, height: 800 },
  args: [`--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
await context.addInitScript(() => {
  if (window !== top || !location.protocol.startsWith('http')) {
    return;
  }
  window.most = 0;
  new MutationObserver(() => {
    window.most = Math.max(window.most, document.querySelectorAll('margin-sidebar').length);
    window.paintedFirst ??= window.most ? performance.getEntriesByName('first-contentful-paint').length === 1 : undefined;
  }).observe(document, { subtree: true, childList: true });
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
await sw.evaluate(() => chrome.storage.local.set({ providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: 'http://127.0.0.1:9/v1', defaultModel: 'm-a', models: ['m-a'] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' }, shortcutNoticeHidden: true, role: ['general'] }));
const page = await context.newPage();
await page.goto(`${base}/quick`);
const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url: `${url}/*` }))[0].id, base);
const clickToolbar = () => sw.evaluate(async (id) => chrome.action.onClicked.dispatch(await chrome.tabs.get(id)), tabId);
const markedOpen = () => sw.evaluate(async (id) => (await chrome.storage.session.get('overlayTabs')).overlayTabs?.includes(id) ?? false, tabId);
const shown = (open, timeout = 8000) => page.waitForFunction((wanted) => Boolean(document.querySelector('margin-sidebar')?.hasAttribute('data-open')) === wanted, open, { timeout }).then(() => true, () => false);
const loaded = async () => {
  mayLoad.resolve();
  await page.waitForFunction(() => document.readyState === 'complete', null, { timeout: 15000 });
  await page.waitForTimeout(600);
};
/**
 * Patch the page's isolated world so the test can count the overlay listeners that are still live.
 * @returns {Promise<void>}
 */
const watchListeners = () => sw.evaluate((id) => chrome.scripting.executeScript({
  target: { tabId: id },
  injectImmediately: true,
  func: () => {
    globalThis.live = new Set();
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (this === window || this === document) {
        const entry = { type, lost: () => options?.signal?.aborted };
        globalThis.live.add(entry);
      }

      return add.call(this, type, listener, options);
    };
    const { onChanged } = chrome.storage;
    globalThis.settings = new Set();
    const [follow, unfollow] = [onChanged.addListener.bind(onChanged), onChanged.removeListener.bind(onChanged)];
    onChanged.addListener = (listener) => {
      globalThis.settings.add(listener);
      follow(listener);
    };
    onChanged.removeListener = (listener) => {
      globalThis.settings.delete(listener);
      unfollow(listener);
    };
  },
}), tabId);
const liveListeners = () => sw.evaluate((id) => chrome.scripting.executeScript({
  target: { tabId: id },
  func: () => ({ resize: [...globalThis.live].filter(({ type, lost }) => type === 'resize' && !lost()).length, pointerup: [...globalThis.live].filter(({ type, lost }) => type === 'pointerup' && !lost()).length, selection: [...globalThis.live].filter(({ type, lost }) => type === 'selectionchange' && !lost()).length, settings: globalThis.settings.size }),
}).then(([{ result }]) => result), tabId);
const panel = async () => {
  const frame = await (async () => {
    for (let tries = 0; tries < 60; tries += 1) {
      const found = page.frames().find((candidate) => candidate.url().includes('/panel.html'));
      if (found) {
        return found;
      }
      await page.waitForTimeout(50);
    }
  })();
  await frame?.waitForSelector('#prompt[contenteditable="true"]', { timeout: 5000 }).catch(() => {});

  return frame;
};
const draft = async () => (await panel())?.evaluate(() => document.getElementById('prompt').textContent);
const hosts = () => page.evaluate(() => ({ now: document.querySelectorAll('margin-sidebar').length, most: window.most }));
const go = (path) => {
  mayLoad = Promise.withResolvers();

  return page.goto(`${base}${path}`, { waitUntil: 'commit' });
};
const pendingTokens = () => sw.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter((key) => key.startsWith('panelToken:')).length);

await clickToolbar();
await shown(true);
await panel();
for (let tries = 0; tries < 40 && !await markedOpen(); tries += 1) {
  await page.waitForTimeout(50);
}

for (const [path, name] of [['/plain', 'a link'], ['/redirect', 'a redirect']]) {
  await go(path);
  const early = await shown(true) && !await page.evaluate(() => document.readyState === 'complete');
  await loaded();
  const count = await hosts();
  ok(`after ${name} the panel is back before the page loads`, early);
  ok(`after ${name} the tab holds one panel throughout`, count.now === 1 && count.most === 1, JSON.stringify(count));
}
ok('each restore cleans up after itself once the page has loaded', await pendingTokens() === 0, String(await pendingTokens()));

await go('/late-text');
await shown(true);
ok('the panel waits for the first paint of the page', await page.evaluate(() => window.paintedFirst === true));
await go('/blank');
ok('a page that paints nothing gets its panel before it loads', await shown(true) && !await page.evaluate(() => document.readyState === 'complete'));

mayLoad = Promise.withResolvers();
await page.reload({ waitUntil: 'commit' });
ok('after a reload the panel is back before the page loads', await shown(true) && !await page.evaluate(() => document.readyState === 'complete'));
await (await panel()).click('#prompt');
await page.keyboard.type('half a thought');
await (await panel()).evaluate(() => {
  window.sameDocument = true;
});
await page.evaluate(() => {
  history.pushState({}, '', '/plain?view=2');
  location.hash = 'part';
});
await loaded();
await page.keyboard.type(' finished');
ok('a draft typed while the page loads survives its load, pushState and a hash change', await draft() === 'half a thought finished' && await (await panel()).evaluate(() => window.sameDocument === true), await draft());

for (const path of ['/write', '/replace', '/hydrate']) {
  await go(path);
  await shown(true);
  await loaded();
  await shown(true, 3000);
  const count = await hosts();
  const usable = await (await panel())?.evaluate(() => Boolean(document.querySelector('#prompt[contenteditable="true"]')));
  ok(`a page that rebuilds its document (${path}) ends with one working panel`, count.now === 1 && count.most === 1 && usable === true, JSON.stringify({ ...count, usable }));
}

for (const path of ['/wrap', '/wrap-on-load', '/wrap-after-load']) {
  await go(path);
  await watchListeners();
  await shown(true);
  if (path !== '/wrap') {
    mayLoad.resolve();
  }
  await page.waitForSelector('#wrapper');
  await loaded();
  await page.waitForTimeout(900);
  const count = await hosts();
  const usable = await (await panel())?.evaluate(() => Boolean(document.querySelector('#prompt[contenteditable="true"]'))).catch(() => false);
  const listeners = Object.values(await liveListeners()).join();
  ok(`a page that wraps its content (${path}) ends with one working panel`, await shown(true, 500) && usable === true && count.now === 1 && count.most === 1 && listeners === '1,1,1,1', JSON.stringify({ ...count, usable, listeners }));
}

await go('/wrap');
await shown(true);
await page.waitForSelector('#wrapper');
await page.waitForTimeout(300);
await clickToolbar();
await page.waitForTimeout(900);
ok('the toolbar button brings the panel back on a page that wrapped its content', await shown(true, 500) && await (await panel())?.evaluate(() => Boolean(document.querySelector('#prompt[contenteditable="true"]'))) === true && !await page.evaluate(() => document.readyState === 'complete'));

await go('/steal');
await shown(true);
await panel();
await loaded();
await page.keyboard.type('to the panel');
ok('a page that takes the focus on load does not receive what the user types into the panel', await draft() === 'to the panel' && await page.inputValue('#field') === '', JSON.stringify([await draft(), await page.inputValue('#field')]));

await go('/steal');
await shown(true);
await panel();
await page.click('#field');
await page.keyboard.type('search');
await loaded();
await page.keyboard.type(' words');
ok('a user typing in the page keeps the focus when the page finishes loading', await page.inputValue('#field') === 'search words', await page.inputValue('#field'));

await go('/eager');
await shown(true);
await page.waitForTimeout(300);
await page.keyboard.type('query');
ok('a user who clicks into the page while the panel comes back keeps the focus', await page.inputValue('#field') === 'query', await page.inputValue('#field'));

await go('/embed');
await shown(true);
await panel();
const embedded = await (await page.waitForSelector('#embed')).contentFrame();
await embedded.click('#field');
await page.keyboard.type('form');
await page.mouse.move(20, 700);
await loaded();
await page.keyboard.type(' text');
ok('a user typing in an iframe of the page keeps the focus when the page finishes loading', await embedded.inputValue('#field') === 'form text', await embedded.inputValue('#field'));

await go('/plain');
await shown(true);
await panel();
const placed = () => page.evaluate(() => ({ html: [...document.documentElement.children].map((element) => element.localName).join(), last: document.body.lastElementChild.localName }));
const loading = await placed();
await (await panel()).evaluate(() => {
  window.sameDocument = true;
});
await loaded();
const settled = await placed();
ok('while a page loads the panel sits at the end of its body, where React 18 can still hydrate the page', loading.html === 'head,body' && loading.last === 'margin-sidebar', JSON.stringify(loading));
ok('once the page has loaded the panel leaves the body without starting over', settled.html === 'head,body,margin-sidebar' && await (await panel()).evaluate(() => window.sameDocument === true), JSON.stringify(settled));

await go('/swap');
await shown(true);
await page.waitForSelector('#field[data-new]');
await clickToolbar();
if (!await shown(true, 1200)) {
  await clickToolbar();
  await shown(true, 1200);
}
const reopened = await (await panel())?.evaluate(() => Boolean(document.querySelector('#prompt[contenteditable="true"]'))).catch(() => false);
ok('the toolbar button brings back a working panel on a page that replaced its body', reopened === true && (await hosts()).now === 1 && !await page.evaluate(() => document.readyState === 'complete'));
await loaded();
ok('that panel still works once the page has loaded', await (await panel())?.evaluate(() => Boolean(document.querySelector('#prompt[contenteditable="true"]'))) === true);

await go('/swap');
await shown(true);
await page.waitForSelector('#field[data-new]');
await page.click('#field');
await page.keyboard.type('new');
await loaded();
await shown(true, 3000);
await page.waitForTimeout(400);
await page.keyboard.type(' field');
ok('a user typing in the body the page swapped in keeps the focus when the panel is rebuilt', await page.inputValue('#field') === 'new field' && (await hosts()).now === 1, await page.inputValue('#field'));

await go('/replace');
await watchListeners();
await shown(true);
await loaded();
await shown(true, 3000);
const live = await liveListeners();
ok('a panel the page threw away leaves no listener behind', Object.values(live).join() === '1,1,1,1', JSON.stringify(live));

await go('/stream');
await page.waitForTimeout(500);
const parsing = await hosts();
const waiting = await pendingTokens();
await clickToolbar();
for (let tries = 0; tries < 100 && await pendingTokens() === waiting; tries += 1) {
  await page.waitForTimeout(50);
}
await page.waitForTimeout(500);
await loaded();
ok('a page that still streams in gets no foreign element', parsing.now === 0, JSON.stringify(parsing));
ok('a click on the toolbar button before the panel is back ends with the panel open', await shown(true, 3000));

await go('/plain');
await shown(true);
await panel();
await clickToolbar();
ok('the toolbar button closes the panel while the page still loads', await shown(false, 1200) && !await page.evaluate(() => document.readyState === 'complete'));
await loaded();
ok('a panel closed while the page loads stays closed', !await page.evaluate(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open') ?? false) && !await markedOpen());

await page.goto(`${base}/quick`);
await clickToolbar();
await shown(true);
const reloaded = await panel();
await reloaded.evaluate(() => { window.beforeReload = true; });
await reloaded.click('#open-options');
const settings = await (await reloaded.waitForSelector('#settings-frame[src]')).contentFrame();
await settings.waitForLoadState();
await settings.evaluate(() => parent.postMessage({ type: 'margin:ui-language' }, location.origin));
await reloaded.waitForFunction(() => !window.beforeReload && document.getElementById('more-chip')?.title);
await clickToolbar();
ok('the toolbar button closes a panel that reloaded itself', await shown(false, 2000));

await page.goto(`${base}/quick`);
await sw.evaluate(`(async () => { ${overlaySource}; const run = async (action) => chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: controlOverlay, args: [action, ${tabId}, await mintPanelToken(${tabId})] }); await Promise.all([run('restore'), run('toggle')]); })()`);
await page.waitForTimeout(800);
ok('a click on the toolbar button while the panel comes back closes it', (await hosts()).now === 1 && await shown(false, 500));

await sw.evaluate((id) => Promise.all([
  chrome.storage.local.set({ conversations: [{ id: 'stored', title: 'Stored', url: 'https://example.com/', preset: 'chat', sessions: {}, createdAt: 1, updatedAt: Date.now(), rev: 1, messages: [{ id: 'q', role: 'user', text: 'Question', sentAt: 1 }, { id: 'a', role: 'assistant', text: 'Stored reply', provider: 'Mock', sentAt: 1 }] }] }),
  chrome.storage.session.set({ [`overlayConversation:${id}`]: 'stored', overlayTabs: [id] }),
]), tabId);
const resumed = async () => (await panel()).waitForSelector('#thread .message.assistant', { timeout: 5000 }).then(() => true, () => false);
await go('/swap');
await page.waitForSelector('#field[data-new]');
await page.click('#field');
await page.keyboard.type('new');
await loaded();
await shown(true, 3000);
const chatIsBack = await resumed();
await page.waitForTimeout(400);
await page.keyboard.type(' field');
ok('a user typing in the page keeps the focus when the panel comes back with a stored chat', chatIsBack && await page.inputValue('#field') === 'new field', await page.inputValue('#field'));

const composerFocused = async () => (await panel()).evaluate(() => document.hasFocus() && document.activeElement?.id === 'prompt');
await (await panel()).click('#toggle-history');
await (await panel()).click('#history-back');
await page.waitForTimeout(400);
ok('Back from the history focuses the composer', await composerFocused());
await (await panel()).click('#toggle-history');
await (await panel()).click('#history-list .history-item');
await page.waitForTimeout(400);
ok('opening a chat from the history focuses the composer', await composerFocused());
await page.click('#field');
await (await panel()).click('#new-chat');
await page.waitForTimeout(200);
ok('New chat focuses the composer', await composerFocused());

await go('/plain');
await shown(true);
await panel();
await loaded();
await page.keyboard.type('to the panel');
ok('a panel that comes back to an untouched page takes the focus', await draft() === 'to the panel', await draft());

await sw.evaluate(() => chrome.storage.local.set({ providers: [], providerChain: [], providerKeys: {} }));
await go('/swap');
await page.waitForSelector('#field[data-new]');
await page.click('#field');
await page.keyboard.type('new');
await loaded();
await shown(true, 3000);
await page.waitForTimeout(1200);
const setupShown = await (await panel()).evaluate(() => !document.getElementById('onboard').hidden);
await page.keyboard.type(' field');
ok('a user typing in the page keeps the focus when the panel comes back with the setup card', setupShown && await page.inputValue('#field') === 'new field', JSON.stringify([setupShown, await page.inputValue('#field')]));

await context.close();
server.close();
