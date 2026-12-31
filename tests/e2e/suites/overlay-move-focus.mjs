import { createServer } from 'node:http';
import { ok, setup } from '../harness.mjs';

const { context, sw, page, server } = await setup();
let mayLoad = Promise.withResolvers();
const web = createServer((req, res) => {
  if (req.url === '/slow.gif') {
    mayLoad.promise.then(() => res.writeHead(204).end());
  } else {
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Page</title><p>Text</p>${req.url === '/slow' ? '<img src="/slow.gif">' : ''}`);
  }
});
await new Promise((resolve) => web.listen(0, resolve));
const base = `http://127.0.0.1:${web.address().port}`;
await page.goto(`${base}/ready`);
const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url: `${url}/*` }))[0].id, base);
await sw.evaluate((id) => chrome.storage.session.set({ overlayTabs: [id] }), tabId);
/**
 * Bring the panel back on a page that still loads, and put the focus on one of its controls.
 * @param {string} control
 * @returns {Promise<import('playwright-core').Frame>}
 */
async function restorePanel (control) {
  mayLoad = Promise.withResolvers();
  await page.goto(`${base}/slow`, { waitUntil: 'commit' });
  await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
  const isPanel = (frame) => frame.url().includes('/panel.html');
  const panel = page.frames().find(isPanel) ?? await page.waitForEvent('framenavigated', { predicate: isPanel });
  await panel.waitForSelector('#prompt[contenteditable="true"]');
  await panel.click(control);

  return panel;
}
const finishLoading = async () => {
  mayLoad.resolve();
  await page.waitForFunction(() => document.querySelector('margin-sidebar').parentNode === document.documentElement);
};
// Moving the frame at load makes Chrome, about once in 2500 moves, blur the focused element inside it; the test blurs it by hand.
const loseFocus = (panel) => panel.evaluate(() => document.activeElement.blur());
const active = (panel) => panel.evaluate(() => document.activeElement.id);

let panel = await restorePanel('#prompt');
await page.keyboard.type('half a thought');
await loseFocus(panel);
await finishLoading();
await page.waitForTimeout(100);
await page.keyboard.type(' finished');
const before = await panel.textContent('#prompt');
ok('a composer blurred just before the panel hears of the move gets the focus back', before === 'half a thought finished', before);

panel = await restorePanel('#prompt');
await page.keyboard.type('half a thought');
await finishLoading();
await page.waitForTimeout(50);
await loseFocus(panel);
await page.waitForTimeout(100);
await page.keyboard.type(' finished');
const after = await panel.textContent('#prompt');
ok('a composer blurred just after the move gets the focus back', after === 'half a thought finished', after);

panel = await restorePanel('#prompt');
await page.keyboard.type('half a thought');
await finishLoading();
// What cannot be seen loses the focus and refuses it, as the composer does while Chrome moves its frame.
await panel.evaluate(async () => {
  document.documentElement.style.visibility = 'hidden';
  await new Promise((resolve) => setTimeout(resolve, 60));
  document.documentElement.style.visibility = '';
});
await page.waitForTimeout(100);
await page.keyboard.type(' finished');
const refused = await panel.textContent('#prompt');
ok('a composer that refuses the focus at first still gets it back', refused === 'half a thought finished', refused);

panel = await restorePanel('#toggle-history');
await panel.waitForFunction(() => document.activeElement.id === 'history-search');
await loseFocus(panel);
await finishLoading();
await page.waitForTimeout(100);
ok('the control that had the focus gets it back, not the composer', await active(panel) === 'history-search', await active(panel));

await panel.click('#history-back');
await page.waitForTimeout(1000);
await loseFocus(panel);
await page.waitForTimeout(100);
ok('a blur long after the move is left alone', await active(panel) === '', await active(panel));

panel = await restorePanel('#toggle-history');
await panel.waitForFunction(() => document.activeElement.id === 'history-search');
await panel.click('.history-empty');
const left = await active(panel);
await finishLoading();
await page.waitForTimeout(100);
const leftBefore = await active(panel);
await panel.click('#history-search');
await panel.click('.history-empty');
await page.waitForTimeout(100);
ok('a user who clicks away from a control keeps it that way, before and after the move', left === '' && leftBefore === '' && await active(panel) === '', JSON.stringify([left, leftBefore, await active(panel)]));

await context.close();
server.close();
web.closeAllConnections();
web.close();
