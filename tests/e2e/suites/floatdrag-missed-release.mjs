import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { overlaySource } from '../harness.mjs';
const server = await startMock();
const port = server.address().port;
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true, locale: 'vi-VN', viewport: { width: 1200, height: 800 },
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const run = (action) => sw.evaluate(`(async () => { ${overlaySource}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(':${port}/page')); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id, await mintPanelToken(tab.id)] }); return r.result; })()`);
const box = () => page.evaluate(() => { const r = document.querySelector('margin-sidebar').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; });
const grab = async () => {
  const host = await box();
  const chip = await sidebar.$eval('.page-chip', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });

  return { x: host.left + chip.x, y: host.top + chip.y };
};

const page = await context.newPage();
let sidebar = null;
await page.goto(`http://127.0.0.1:${port}/page`);
await run('open'); await page.waitForTimeout(800);
sidebar = page.frames().find((frame) => frame.url().includes('/panel.html'));
await sidebar.waitForSelector('html[data-float]');

const loseNextRelease = () => {
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, (event) => event.stopImmediatePropagation(), { capture: true, once: true });
  }
};
await sidebar.evaluate(loseNextRelease);
await page.evaluate(loseNextRelease);
const from = await grab();
await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x - 4, from.y + 2);
await page.waitForFunction(() => document.querySelector('margin-sidebar').hasAttribute('data-dragging'));
await page.mouse.up();
const stuck = await box();
await page.mouse.move(from.x - 200, from.y + 100, { steps: 10 });
await page.waitForTimeout(300);
ok('moving the mouse with no button down ends a drag whose release the panel missed', await page.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-dragging')));
ok('the card does not follow a pointer with no button down', JSON.stringify(await box()) === JSON.stringify(stuck), JSON.stringify({ stuck, now: await box() }));
await sidebar.dblclick('.page-chip', { timeout: 5000 }).then(() => ok('the toolbar takes a double-click again', true), (error) => ok('the toolbar takes a double-click again', false, error.message.split('\n')[0]));
await context.close(); server.close();
