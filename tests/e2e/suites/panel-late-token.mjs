import { setup, ok, overlaySource } from '../harness.mjs';

const { context, sw, page, server, port } = await setup();
await context.addInitScript(() => {
  const deafUntil = Date.now() + 7000;
  window.addEventListener('message', (event) => {
    if (location.pathname === '/panel.html' && event.data?.type === 'margin:port' && Date.now() < deafUntil) {
      event.stopImmediatePropagation();
    }
  }, true);
});
await page.goto(`http://127.0.0.1:${port}/page?late`);
const run = (action) => sw.evaluate(`(async () => { ${overlaySource}; const [tab] = await chrome.tabs.query({ url: 'http://127.0.0.1:${port}/page?late' }); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id, await mintPanelToken(tab.id)] }); })()`);
await run('open');
await page.waitForTimeout(7500);
const panel = page.frames().find((frame) => frame.url().includes('/panel.html'));
ok('a panel that got no token shows no controls', await panel.evaluate(() => document.querySelectorAll('button, input').length) === 0);
await run('close');
await run('open');
ok('opening the sidebar again starts a panel that missed its token', await panel.waitForSelector('.preset', { timeout: 8000 }).then(() => true, () => false));
await context.close();
server.close();
