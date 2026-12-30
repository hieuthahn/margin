import { setup, ok, overlaySource } from '../harness.mjs';

const { context, sw, page, server, port } = await setup();
await context.addInitScript((deafUntil) => {
  window.addEventListener('message', (event) => {
    if (location.pathname === '/panel.html' && event.data?.type === 'margin:port' && Date.now() < deafUntil) {
      event.stopImmediatePropagation();
    }
  }, true);
}, Date.now() + 8000);
await page.goto(`http://127.0.0.1:${port}/page?late`);
const run = (action) => sw.evaluate(`(async () => { ${overlaySource}; const [tab] = await chrome.tabs.query({ url: 'http://127.0.0.1:${port}/page?late' }); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id, await mintPanelToken(tab.id)] }); })()`);
await run('open');
await page.waitForTimeout(8500);
const panel = page.frames().find((frame) => frame.url().includes('/panel.html'));
ok('a panel that got no token shows no controls', await panel.evaluate(() => document.querySelectorAll('button, input').length) === 0);
await run('close');
await sw.evaluate(async () => chrome.storage.session.remove(Object.keys(await chrome.storage.session.get(null)).filter((key) => key.startsWith('panelToken:'))));
await run('open');
ok('opening the sidebar again starts a panel whose first token was missed and expired', await panel.waitForSelector('.preset', { timeout: 8000 }).then(() => true, () => false));
await context.close();
server.close();
