import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { overlaySource } from '../harness.mjs';
const server = await startMock();
const port = server.address().port;
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true, locale: 'vi-VN',
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
await sw.evaluate((base) => chrome.storage.local.set({ providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: ['m-a'] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' } }), `http://127.0.0.1:${port}/v1`);
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const run = (action) => sw.evaluate(`(async () => { ${overlaySource}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(':${port}/page')); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id, await mintPanelToken(tab.id)] }); return r.result; })()`);
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
const isOpen = () => page.evaluate(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open') ?? false);
await run('open'); await page.waitForTimeout(800);
ok('overlay opens', await isOpen());
await page.mouse.click(100, 200); await page.waitForTimeout(400);
ok('setting off: click outside keeps it open', await isOpen());
await sw.evaluate(() => chrome.storage.local.set({ closeOnOutsideClick: true })); await page.waitForTimeout(200);
const p = await page.locator('article p').first().boundingBox();
await page.mouse.move(p.x + 2, p.y + p.height / 2); await page.mouse.down(); await page.mouse.move(p.x + 200, p.y + p.height / 2, { steps: 8 }); await page.mouse.up();
await page.waitForTimeout(400);
ok('setting on: selecting text keeps it open', await isOpen());
await page.mouse.click(300, 600); await page.waitForTimeout(100);
await page.mouse.click(300, 600); await page.waitForTimeout(400);
ok('setting on: a plain click outside closes it', !(await isOpen()));
await run('open'); await page.waitForTimeout(800);
const frame = page.frames().find((f) => f.url().includes('panel.html'));
await frame.waitForSelector('#prompt');
await frame.click('#prompt'); await page.waitForTimeout(300);
ok('clicking inside the sidebar keeps it open', await isOpen());
for (let i = 0; i < 3; i++) {
  await frame.click('#open-options'); await page.waitForTimeout(500);
}
const settings = frame.childFrames().find((f) => f.url().includes('options.html'));
await settings.waitForSelector('.settings-nav');
await settings.click('.settings-nav a[data-pane-link="providers"]'); await page.waitForTimeout(500);
ok('opening and clicking inside the settings view keeps it open', await isOpen());
await frame.click('#settings-back'); await page.waitForTimeout(300);
await frame.fill('#prompt', 'Xem @'); await page.waitForTimeout(400);
const menuOpen = () => frame.$eval('#slash-menu', (m) => !m.hidden);
const had = await menuOpen();
await sw.evaluate(() => chrome.storage.local.set({ closeOnOutsideClick: false }));
await page.mouse.click(100, 200); await page.waitForTimeout(300);
const gone = !(await menuOpen());
await frame.click('#prompt'); await page.waitForTimeout(500);
ok('@ menu returns after focus leaves to the web page and comes back', had && gone && await menuOpen(), JSON.stringify({ had, gone }));
await frame.fill('#prompt', '/'); await page.waitForTimeout(300);
await frame.click('.empty-logo'); await page.waitForTimeout(200);
await frame.click('#prompt'); await page.waitForTimeout(400);
ok('/ menu returns after focus moves elsewhere in the sidebar', await menuOpen());
await context.close(); server.close();
