import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { ext, overlaySource } from '../harness.mjs';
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
const stored = () => sw.evaluate(() => chrome.storage.local.get('sidebarMode')).then((values) => values.sidebarMode);
const margins = () => page.evaluate(() => { const s = getComputedStyle(document.documentElement); return { left: Math.round(parseFloat(s.marginLeft)), right: Math.round(parseFloat(s.marginRight)) }; });
const box = () => page.evaluate(() => { const r = document.querySelector('margin-sidebar').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width) }; });
const noMargin = async () => JSON.stringify(await margins()) === '{"left":0,"right":0}' && !(await page.evaluate(() => Boolean(document.getElementById('margin-push-style'))));
const trigger = '#mode-switch .dd-trigger';
const menu = async () => {
  await sidebar.click(trigger);
  await sidebar.waitForSelector('#mode-switch .dd-pop:popover-open');
  await page.waitForTimeout(250);

  return sidebar.$$eval('#mode-switch .dd-opt', (all) => all.map((e) => ({ text: e.textContent.trim(), checked: e.getAttribute('aria-selected') === 'true' && getComputedStyle(e.querySelector('.dd-check')).visibility === 'visible' })));
};
const choose = async (label) => {
  await menu();
  await sidebar.click(`#mode-switch .dd-opt:has-text("${label}")`);
  await page.waitForTimeout(400);
};

const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await run('open'); await page.waitForTimeout(800);
let sidebar = page.frames().find((frame) => frame.url().includes('/panel.html'));
await sidebar.waitForSelector(trigger);

const floating = await box();
ok('floating leaves no page margin', await noMargin(), JSON.stringify(await margins()));
ok('floating host is inset 12px from the viewport edges', floating.right === 1188 && floating.top === 12 && floating.bottom < 788, JSON.stringify(floating));
ok('floating host has 16px rounded corners', await page.evaluate(() => getComputedStyle(document.querySelector('margin-sidebar')).borderRadius === '16px'));
ok('floating host carries no data-mode', await page.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-mode')));

ok('switcher has an accessible name', (await sidebar.getAttribute(trigger, 'aria-label')) === 'Chế độ hiển thị');
ok('switcher sits left of the close button', await sidebar.evaluate(() => document.getElementById('close-panel').previousElementSibling?.id === 'mode-switch'));
const first = await menu();
ok('menu lists Sidebar, Floating, Open in New Tab', JSON.stringify(first.map((o) => o.text)) === JSON.stringify(['Thanh bên', 'Nổi', 'Mở trong tab mới']), JSON.stringify(first));
ok('Floating carries the only checkmark', JSON.stringify(first.map((o) => o.checked)) === '[false,true,false]', JSON.stringify(first));
ok('menu draws a divider above Open in New Tab', await sidebar.$eval('#mode-switch .dd-opt:last-child', (e) => e.classList.contains('is-divided')));
await page.keyboard.press('Escape'); await page.waitForTimeout(250);

const native = !process.env.MARGIN_FIREFOX;
const hostOpen = () => page.evaluate(() => document.querySelector('margin-sidebar').hasAttribute('data-open'));
const reopenFloating = async () => {
  await sw.evaluate(async (match) => chrome.sidePanel.close({ tabId: (await chrome.tabs.query({})).find((t) => (t.url ?? '').includes(match)).id }).catch(() => {}), `:${port}/page`);
  await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
  await run('open'); await page.waitForTimeout(800);
  sidebar = page.frames().find((frame) => frame.url().includes('/panel.html'));
  await sidebar.waitForSelector(trigger);
};
const nativeOptions = () => sw.evaluate(async (match) => chrome.sidePanel.getOptions({ tabId: (await chrome.tabs.query({})).find((t) => (t.url ?? '').includes(match)).id }), `:${port}/page`);
await page.evaluate(() => { document.querySelector('margin-sidebar').dataset.marker = 'same'; });
await sidebar.evaluate(() => { window.sameDocument = true; });
await choose('Thanh bên');
ok('choosing Sidebar writes the mode', (await stored()) === 'push', await stored());
if (native) {
  const bound = await nativeOptions();
  ok('choosing Sidebar binds the browser side panel to the tab and closes the overlay', bound.enabled && /^panel\.html\?tab=\d+$/.test(bound.path) && !(await hostOpen()), JSON.stringify(bound));
  ok('choosing Sidebar leaves the page margin alone', await noMargin(), JSON.stringify(await margins()));
  await reopenFloating();
  ok('the floating overlay opens again after Sidebar', (await box()).right === 1188);
} else {
  const pushed = await box();
  ok('choosing Sidebar margins the page without reopening', (await margins()).right === pushed.width && pushed.right === 1200 && pushed.top === 0, JSON.stringify({ margins: await margins(), pushed }));
  ok('the panel kept its document and the host stayed open', await sidebar.evaluate(() => window.sameDocument === true) && await page.evaluate(() => document.querySelector('margin-sidebar').dataset.marker === 'same' && document.querySelector('margin-sidebar').hasAttribute('data-open')));
  const afterSidebar = await menu();
  ok('Sidebar now carries the only checkmark', JSON.stringify(afterSidebar.map((o) => o.checked)) === '[true,false,false]', JSON.stringify(afterSidebar));
  await page.keyboard.press('Escape'); await page.waitForTimeout(250);

  await choose('Nổi');
  ok('choosing Floating writes the mode', (await stored()) === 'overlay', await stored());
  ok('choosing Floating removes the page margin', await noMargin(), JSON.stringify(await margins()));
  ok('choosing Floating insets the host again', (await box()).right === 1188);
}

await sidebar.focus(trigger);
await page.keyboard.press('ArrowDown'); await page.waitForTimeout(250);
await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter'); await page.waitForTimeout(400);
if (native) {
  ok('the keyboard opens the menu and picks Sidebar', (await stored()) === 'push' && !(await hostOpen()) && (await nativeOptions()).enabled, `${await stored()} ${await hostOpen()}`);
  await reopenFloating();
  await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' })); await page.waitForTimeout(400);
  const synced = await menu();
  ok('a change made elsewhere moves the checkmark', JSON.stringify(synced.map((o) => o.checked)) === '[true,false,false]', JSON.stringify(synced));
  ok('a change made elsewhere leaves the overlay and the page alone', await hostOpen() && await noMargin());
  await page.keyboard.press('Escape'); await page.waitForTimeout(250);
  await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' })); await page.waitForTimeout(300);
} else {
  ok('the keyboard opens the menu and picks Sidebar', (await stored()) === 'push' && (await margins()).right > 300, `${await stored()} ${JSON.stringify(await margins())}`);
  ok('focus returns to the switcher after picking', await sidebar.evaluate(() => document.activeElement?.closest('#mode-switch') !== null));
  await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' })); await page.waitForTimeout(400);
  const synced = await menu();
  ok('a change made elsewhere moves the checkmark', JSON.stringify(synced.map((o) => o.checked)) === '[false,true,false]', JSON.stringify(synced));
  await page.keyboard.press('Escape'); await page.waitForTimeout(250);
}

// The Firefox run stands in a frame for the background and BiDi cannot see top-level moz-extension tabs.
if (!process.env.MARGIN_FIREFOX) {
  const tabId = await sw.evaluate(async (match) => (await chrome.tabs.query({})).find((t) => (t.url ?? '').includes(match)).id, `:${port}/page`);
  await sw.evaluate(() => { globalThis.seen = []; chrome.runtime.onMessage.addListener((message) => { globalThis.seen.push(message); }); });
  await choose('Mở trong tab mới');
  const seen = await sw.evaluate(() => globalThis.seen.filter((m) => m.type === 'open-in-tab'));
  ok('Open in New Tab posts open-in-tab with the tab id', seen.length === 1 && seen[0].tabId === tabId && Object.keys(seen[0]).length === 2, JSON.stringify({ seen, tabId }));
  await page.waitForTimeout(500);
  const tabPanels = context.pages().filter((other) => other.url().includes(`panel.html?source=${tabId}`));
  ok('Open in New Tab keeps the mode and moves the panel into a tab', (await stored()) === 'overlay' && tabPanels.length === 1 && await page.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-open')), JSON.stringify(context.pages().map((other) => other.url())));
  await Promise.all(tabPanels.map((other) => other.close()));
  await page.bringToFront();
  await run('open'); await page.waitForTimeout(800);
}

const before = await box();
await page.mouse.move(before.left + 1, 300); await page.mouse.down(); await page.mouse.move(before.left - 99, 300, { steps: 6 }); await page.mouse.up();
await page.waitForTimeout(200);
const resized = await box();
ok('the grip still resizes the floating card', resized.width > before.width + 50 && resized.right === 1188, JSON.stringify({ before, resized }));

await sw.evaluate(() => chrome.storage.local.set({ sidebarSide: 'left' })); await page.waitForTimeout(300);
const onLeft = await box();
ok('floating honors the left side', onLeft.left === 12 && onLeft.top === 12, JSON.stringify(onLeft));
await run('close'); await page.waitForTimeout(500);
ok('a closed left card fades out in place', await page.evaluate(() => { const s = getComputedStyle(document.querySelector('margin-sidebar')); return s.visibility === 'hidden' && s.opacity === '0'; }));
await sw.evaluate(() => chrome.storage.local.set({ sidebarSide: 'right' }));

await page.emulateMedia({ reducedMotion: 'reduce' });
await run('open'); await page.waitForTimeout(600);
const calm = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('margin-sidebar')); return { transform: s.transform, opacity: s.opacity }; });
ok('reduced motion fades in place and stays inset', calm.transform === 'none' && calm.opacity === '1' && (await box()).right === 1188, JSON.stringify(calm));
await run('close'); await page.waitForTimeout(400);

const standalone = await context.newPage();
await standalone.goto(`chrome-extension://${ext}/panel.html`);
await standalone.waitForSelector('#close-panel', { state: 'attached' });
await standalone.waitForTimeout(500);
ok('the switcher never shows outside the embedded panel', (await standalone.$$('#mode-switch')).length === 0);
await context.close(); server.close();
