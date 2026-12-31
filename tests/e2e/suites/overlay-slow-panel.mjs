import { createServer } from 'node:http';
import { ok, setup } from '../harness.mjs';

const { context, sw, server } = await setup();
// The real panel blocks its own process here, so the page stays responsive while the panel starts.
await context.addInitScript(() => {
  if (location.pathname === '/panel.html') {
    const end = Date.now() + 1800;
    while (Date.now() < end);
  }
});
let release = Promise.withResolvers();
const web = createServer((req, res) => {
  const send = (body) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Page</title>${body}`);
  if (req.url === '/panel') {
    release.promise.then(() => send('<input id="prompt"><script>addEventListener("message", ({ data }) => data.type === "margin:opened" && document.getElementById("prompt").focus())</script>'));
  } else {
    send(`<input id="field">${req.url === '/page' ? '<iframe id="embed" src="/embed"></iframe>' : ''}`);
  }
});
await new Promise((resolve) => web.listen(0, resolve));
const { port } = web.address();
const base = `http://127.0.0.1:${port}`;
const isOpen = () => page.evaluate(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open') ?? false);
let page;
let clickToolbar;
/**
 * Open the panel in a new tab while its frame is still loading, which the overlay waits for only 600 ms.
 * @param {{ meanwhile?: () => Promise<void>, real?: boolean }} [options] what the user does right after the click, before the panel shows, and whether to load the real panel
 * @returns {Promise<boolean>} whether the page kept the focus after the panel appeared
 */
async function openSlowPanel ({ meanwhile, real = false } = {}) {
  release = Promise.withResolvers();
  await page?.close();
  page = await context.newPage();
  await page.goto(`${base}/page`);
  const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, `${base}/page`);
  if (!real) {
    await sw.evaluate(({ id, url }) => chrome.scripting.executeScript({ target: { tabId: id }, args: [url], func: (slow) => { chrome.runtime.getURL = () => slow; } }), { id: tabId, url: `http://localhost:${port}/panel` });
  }
  clickToolbar = () => sw.evaluate(async (id) => chrome.action.onClicked.dispatch(await chrome.tabs.get(id)), tabId);
  await page.click('#field');
  await clickToolbar();
  await meanwhile?.();
  await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
  await page.waitForTimeout(200);

  return page.evaluate(() => document.activeElement.id === 'field');
}
/**
 * Let the panel load, then give it the time to take the focus.
 * @returns {Promise<import('playwright-core').Frame>}
 */
async function finishPanel () {
  release.resolve();
  const isPanel = (frame) => frame.url().endsWith('/panel');
  const panel = page.frames().find(isPanel) ?? await page.waitForEvent('framenavigated', { predicate: isPanel });
  await panel.waitForSelector('#prompt');
  await page.waitForTimeout(400);

  return panel;
}

const waited = await openSlowPanel();
const panel = await finishPanel();
await page.keyboard.type('to the panel');
ok('a panel that loads slowly takes the focus once it has loaded, not before', waited && await panel.inputValue('#prompt') === 'to the panel' && await page.inputValue('#field') === '', JSON.stringify([waited, await panel.inputValue('#prompt'), await page.inputValue('#field')]));

await openSlowPanel();
await page.click('#field');
await page.keyboard.type('search');
await finishPanel();
await page.keyboard.type(' words');
ok('a user who goes back to the page while the panel loads keeps the focus', await page.inputValue('#field') === 'search words', await page.inputValue('#field'));

let shownBefore = true;
await openSlowPanel({
  meanwhile: async () => {
    await page.keyboard.type('early');
    shownBefore = await isOpen();
  },
});
await finishPanel();
await page.keyboard.type(' bird');
ok('a user who types in the page before the panel shows keeps the focus', !shownBefore && await page.inputValue('#field') === 'early bird', JSON.stringify([shownBefore, await page.inputValue('#field')]));

await openSlowPanel();
const embedded = await (await page.waitForSelector('#embed')).contentFrame();
await embedded.click('#field');
await page.keyboard.type('form');
await finishPanel();
await page.keyboard.type(' text');
ok('a user who types in an iframe of the page while the panel loads keeps the focus', await embedded.inputValue('#field') === 'form text', await embedded.inputValue('#field'));

await openSlowPanel();
await clickToolbar();
await page.waitForFunction(() => !document.querySelector('margin-sidebar').hasAttribute('data-open'));
await finishPanel();
ok('a panel closed while it loads stays closed and leaves the focus alone', !await isOpen() && await page.evaluate(() => document.activeElement.localName !== 'margin-sidebar'));

const realPanel = async () => {
  const isPanel = (frame) => frame.url().includes('/panel.html');
  const frame = page.frames().find(isPanel) ?? await page.waitForEvent('framenavigated', { predicate: isPanel });
  await frame.waitForSelector('#prompt[contenteditable="true"]');
  await page.waitForTimeout(700);

  return { typed: () => frame.evaluate(() => document.getElementById('prompt').textContent) };
};
await openSlowPanel({ real: true });
await page.click('#field');
await page.keyboard.type('search');
const ignored = await realPanel();
await page.keyboard.type(' words');
ok('the real panel leaves the focus with a user who went back to the page while it started', await page.inputValue('#field') === 'search words' && await ignored.typed() === '', JSON.stringify([await page.inputValue('#field'), await ignored.typed()]));

await openSlowPanel({ real: true });
const wantedPanel = await realPanel();
await page.keyboard.type('question');
ok('the real panel takes the focus once it has started when the user waits for it', await wantedPanel.typed() === 'question' && await page.inputValue('#field') === '', JSON.stringify([await page.inputValue('#field'), await wantedPanel.typed()]));

await context.close();
server.close();
web.closeAllConnections();
web.close();
