import { setup, ok } from '../harness.mjs';

const { context, sw, page, server, port } = await setup();
await context.addInitScript(() => {
  if (location.pathname !== '/panel.html' || sessionStorage.getItem('startedOnce')) {
    return;
  }
  sessionStorage.setItem('startedOnce', 'yes');
  window.missedOffers = 0;
  window.addEventListener('message', (event) => {
    if (event.data?.type === 'margin:port') {
      window.missedOffers += 1;
      event.stopImmediatePropagation();
    }
  }, true);
});
await page.goto(`http://127.0.0.1:${port}/page?late`);
const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, `http://127.0.0.1:${port}/page?late`);
// A tab in the background draws no frames, so its panel stays wanted but not yet open.
await sw.evaluate(async (id) => {
  await chrome.scripting.executeScript({ target: { tabId: id }, func: () => { globalThis.requestAnimationFrame = () => 0; } });
  await chrome.storage.session.set({ overlayTabs: [id] });
}, tabId);
const finishLoading = () => sw.evaluate(async (id) => chrome.tabs.onUpdated.dispatch(id, { status: 'complete' }, await chrome.tabs.get(id)), tabId);
await finishLoading();
const isPanel = (frame) => frame.url().includes('/panel.html');
const panel = page.frames().find(isPanel) ?? await page.waitForEvent('framenavigated', { predicate: isPanel });
await panel.waitForFunction(() => window.missedOffers === 20, null, { polling: 100 });
// The overlay gives up one 250 ms step after its last offer.
await page.waitForTimeout(1000);
ok('a restored panel that got no token shows no controls', await panel.evaluate(() => document.querySelectorAll('button, input').length) === 0);
// Chrome reports the tab as loading again while the panel restarts, so restores overlap.
await Promise.all([finishLoading(), finishLoading(), finishLoading()]);
ok('the next restore starts that panel with the token it was given', await panel.waitForSelector('.preset', { timeout: 8000 }).then(() => true, () => false));
const unspent = await sw.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter((key) => key.startsWith('panelToken:')).length);
ok('restores that arrive while it starts leave it alone', unspent === 1, `${unspent} unspent tokens, 1 from the first restore expected`);
await context.close();
server.close();
