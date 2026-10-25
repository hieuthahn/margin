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
const runOn = (match, action) => sw.evaluate(`(async () => { ${overlaySource}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(${JSON.stringify(match)})); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id, await mintPanelToken(tab.id)] }); return r.result; })()`);
const run = (action) => runOn(`:${port}/page`, action);
const setStored = (values) => sw.evaluate((v) => chrome.storage.local.set(v), values);
const margins = (target) => target.evaluate(() => { const s = getComputedStyle(document.documentElement); return { left: Math.round(parseFloat(s.marginLeft)), right: Math.round(parseFloat(s.marginRight)) }; });
const box = () => page.evaluate(() => { const r = document.querySelector('margin-sidebar').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }; });
const pushStyle = (target) => target.evaluate(() => Boolean(document.getElementById('margin-push-style')));

const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html`);
await options.waitForSelector('#mode-slot .dd-trigger');
ok('mode picker defaults to over the page', (await options.textContent('#mode-slot .dd-text')) === 'Phủ lên trang');
await options.click('#mode-slot .dd-trigger');
await options.click('#mode-slot .dd-opt:has-text("Cạnh trang")');
await options.click('.save');
await options.waitForFunction(() => document.querySelector('.save').disabled);
ok('push is saved', (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode === 'push');
await options.click('#reset');
ok('reset puts the picker back on over the page', (await options.textContent('#mode-slot .dd-text')) === 'Phủ lên trang');
await options.close();
await setStored({ sidebarMode: 'bogus' });

const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await run('open'); await page.waitForTimeout(800);
ok('default overlay leaves no page margin', JSON.stringify(await margins(page)) === '{"left":0,"right":0}' && !(await pushStyle(page)), JSON.stringify(await margins(page)));
ok('default overlay has no data-mode', await page.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-mode')));
await run('close'); await page.waitForTimeout(400);

await setStored({ sidebarMode: 'push' }); await page.waitForTimeout(200);
await run('open'); await page.waitForTimeout(800);
const opened = await box();
ok('push mode sets data-mode', await page.evaluate(() => document.querySelector('margin-sidebar').getAttribute('data-mode') === 'push'));
ok('push open margins the page by the panel width', JSON.stringify(await margins(page)) === JSON.stringify({ left: 0, right: opened.width }) && opened.width > 300, JSON.stringify({ margins: await margins(page), opened }));
ok('the page content ends where the panel starts', await page.evaluate(() => Math.round(document.body.getBoundingClientRect().right) <= document.querySelector('margin-sidebar').getBoundingClientRect().left + 1));

await page.mouse.move(opened.left + 1, 300); await page.mouse.down(); await page.mouse.move(opened.left - 99, 300, { steps: 6 }); await page.mouse.up();
await page.waitForTimeout(200);
const wider = await box();
ok('grip resize widens the panel', wider.width > opened.width + 50, JSON.stringify({ before: opened.width, after: wider.width }));
ok('grip resize keeps the margin equal to the width', (await margins(page)).right === wider.width, JSON.stringify(await margins(page)));

await setStored({ closeOnOutsideClick: true }); await page.waitForTimeout(200);
await page.mouse.click(100, 200); await page.waitForTimeout(100);
await page.mouse.click(100, 200); await page.waitForTimeout(500);
ok('close on outside click never closes push mode', await page.evaluate(() => document.querySelector('margin-sidebar').hasAttribute('data-open')));
await setStored({ closeOnOutsideClick: false });

await run('capture-hide');
ok('capture-hide keeps the page margin', (await margins(page)).right === wider.width, JSON.stringify(await margins(page)));
await run('capture-show');
ok('capture-show keeps the page margin', (await margins(page)).right === wider.width, JSON.stringify(await margins(page)));

const sidebar = page.frames().find((frame) => frame.url().includes('/panel.html'));
await sidebar.waitForSelector('#toggle-full');
await sidebar.click('#toggle-full'); await page.waitForTimeout(300);
ok('data-full never pushes the page to zero width', await page.evaluate(() => document.querySelector('margin-sidebar').hasAttribute('data-full')) && JSON.stringify(await margins(page)) === '{"left":0,"right":0}', JSON.stringify(await margins(page)));
await sidebar.click('#toggle-full'); await page.waitForTimeout(300);
ok('leaving data-full pushes the page again', (await margins(page)).right === wider.width, JSON.stringify(await margins(page)));

await run('close'); await page.waitForTimeout(500);
ok('close removes the margin', JSON.stringify(await margins(page)) === '{"left":0,"right":0}', JSON.stringify(await margins(page)));
ok('close removes the injected style', !(await pushStyle(page)));

await setStored({ sidebarSide: 'left' }); await page.waitForTimeout(200);
await run('open'); await page.waitForTimeout(800);
const left = await box();
ok('left side pushes from the left', JSON.stringify(await margins(page)) === JSON.stringify({ left: left.width, right: 0 }) && left.left === 0, JSON.stringify({ margins: await margins(page), left }));
await run('close'); await page.waitForTimeout(500);
await setStored({ sidebarSide: 'right' }); await page.waitForTimeout(200);

await setStored({ sidebarMode: 'overlay' }); await page.waitForTimeout(200);
await run('open'); await page.waitForTimeout(800);
ok('overlay again leaves the page alone', JSON.stringify(await margins(page)) === '{"left":0,"right":0}');
await setStored({ sidebarMode: 'push' }); await page.waitForTimeout(300);
ok('switching to push while open pushes at once', (await margins(page)).right === (await box()).width, JSON.stringify(await margins(page)));
await setStored({ sidebarMode: 'overlay' }); await page.waitForTimeout(300);
ok('switching to overlay while open frees the page at once', JSON.stringify(await margins(page)) === '{"left":0,"right":0}' && !(await pushStyle(page)), JSON.stringify(await margins(page)));
await run('close'); await page.waitForTimeout(400);

await setStored({ sidebarMode: 'push' });
const page2 = await context.newPage();
await page2.goto(`http://127.0.0.1:${port}/page?b`);
const plant = (open) => page2.evaluate((isOpen) => {
  const stale = document.createElement('crest-ai-sidebar');
  if (isOpen) { stale.setAttribute('data-open', ''); }
  const style = document.createElement('style');
  style.id = 'margin-push-style';
  style.textContent = 'html { margin-right: 400px !important; }';
  document.documentElement.append(stale, style);
}, open);
await plant(true);
ok('planted stale margin is in effect', (await margins(page2)).right === 400);
await runOn('/page?b', 'toggle'); await page2.waitForTimeout(400);
ok('heal removes the stale margin with the stale host', (await margins(page2)).right === 0 && !(await pushStyle(page2)), JSON.stringify(await margins(page2)));
await plant(false);
await runOn('/page?b', 'heal'); await page2.waitForTimeout(400);
ok('heal removes a stale margin when no host was open', (await margins(page2)).right === 0 && !(await pushStyle(page2)), JSON.stringify(await margins(page2)));
await context.close(); server.close();
