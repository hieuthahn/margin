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
const stored = () => sw.evaluate(() => chrome.storage.local.get('floatPosition')).then((values) => values.floatPosition);
const box = () => page.evaluate(() => { const r = document.querySelector('margin-sidebar').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; });
const marginRight = () => page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.documentElement).marginRight)));
const insideViewport = async () => {
  const { left, right, top, bottom } = await box();
  const { width, height } = page.viewportSize();

  return left >= 0 && top >= 0 && right <= width && bottom <= height;
};
const grab = async () => {
  const host = await box();
  const chip = await sidebar.$eval('.page-chip', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });

  return { x: host.left + chip.x, y: host.top + chip.y };
};
const dragBy = async (dx, dy) => {
  const from = await grab();
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 }); await page.mouse.up();
  for (let tries = 0; tries < 30; tries += 1) {
    await page.waitForTimeout(100);
    const now = await box();
    const saved = await stored();
    if (saved?.x === now.left && saved?.y === now.top) {
      break;
    }
  }
};
const open = async () => {
  await run('open'); await page.waitForTimeout(800);
  sidebar = page.frames().find((frame) => frame.url().includes('/panel.html'));
  await sidebar.waitForSelector('#close-panel');
  await sidebar.waitForSelector('html[data-float]');
};

const page = await context.newPage();
let sidebar = null;
await page.goto(`http://127.0.0.1:${port}/page`);
await open();

const home = await box();
ok('the card starts in the top right inset spot', home.right === 1188 && home.top === 12, JSON.stringify(home));
ok('the card is shorter than the viewport so it can travel', home.height < 776 && home.height > 600, JSON.stringify(home));
ok('the toolbar shows a grab cursor in floating mode', await sidebar.evaluate(() => getComputedStyle(document.querySelector('.toolbar')).cursor === 'grab'));

await dragBy(-300, 40);
const moved = await box();
ok('dragging the toolbar moves the card', moved.left === home.left - 300 && moved.top === home.top + 40, JSON.stringify({ home, moved }));
ok('the page margin stays 0 while the card moves', (await marginRight()) === 0 && !(await page.evaluate(() => Boolean(document.getElementById('margin-push-style')))));
ok('the position is stored', JSON.stringify(await stored()) === JSON.stringify({ x: moved.left, y: moved.top }), JSON.stringify(await stored()));

await dragBy(-600, -60);
const corner = await box();
ok('the card stops flush against the left and top edges', corner.left === 0 && corner.top === 0, JSON.stringify(corner));
await dragBy(900, 700);
const far = await box();
ok('the card stops flush against the right and bottom edges', far.right === 1200 && far.bottom === 800, JSON.stringify(far));
await dragBy(-900, -100);

await run('close'); await page.waitForTimeout(500);
await open();
const reopened = await box();
ok('the position survives close and reopen', reopened.left === 0 && reopened.top === 0, JSON.stringify(reopened));

await page.setViewportSize({ width: 700, height: 500 });
await page.waitForTimeout(300);
await dragBy(300, 300);
await page.setViewportSize({ width: 520, height: 420 });
await page.waitForTimeout(300);
ok('a small window keeps the card fully visible', await insideViewport(), JSON.stringify(await box()));
await page.setViewportSize({ width: 1200, height: 800 });
await page.waitForTimeout(300);

await dragBy(-200, 60);
const shifted = await box();
await sidebar.dblclick('.page-chip');
await page.waitForTimeout(250);
const reset = await box();
ok('double-clicking the toolbar returns to the default spot', reset.right === 1188 && reset.top === 12 && shifted.left !== reset.left, JSON.stringify({ shifted, reset }));
ok('the stored position is cleared', (await stored()) === undefined, JSON.stringify(await stored()));

await dragBy(-250, 30);
const beforeButtons = await box();
await sidebar.click('#mode-switch .dd-trigger');
await sidebar.waitForSelector('#mode-switch .dd-pop:popover-open');
ok('the switcher still opens after a drag', true);
await page.keyboard.press('Escape'); await page.waitForTimeout(250);
ok('clicking a header button does not move the card', JSON.stringify(await box()) === JSON.stringify(beforeButtons));

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' })); await page.waitForTimeout(400);
if (process.env.MARGIN_FIREFOX) {
  const pushed = await box();
  ok('sidebar mode ignores the floating position', pushed.right === 1200 && pushed.top === 0 && pushed.bottom === 800 && (await marginRight()) === pushed.width, JSON.stringify(pushed));
  await dragBy(-200, 0);
  ok('sidebar mode does not move on toolbar drag', JSON.stringify(await box()) === JSON.stringify(pushed));
  ok('the toolbar shows no grab cursor in sidebar mode', await sidebar.evaluate(() => getComputedStyle(document.querySelector('.toolbar')).cursor !== 'grab'));
} else {
  ok('Chrome puts the floating card away without a page margin when the mode turns to Sidebar elsewhere', await page.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-open')) && (await marginRight()) === 0);
}
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' })); await page.waitForTimeout(400);
if (!process.env.MARGIN_FIREFOX) {
  await run('open'); await page.waitForTimeout(800);
  sidebar = page.frames().find((frame) => frame.url().includes('/panel.html'));
}
ok('floating comes back to the remembered position', (await box()).left === beforeButtons.left, JSON.stringify(await box()));

await sidebar.click('#close-panel'); await page.waitForTimeout(500);
ok('the close button still closes the card', await page.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-open')));
await context.close(); server.close();
