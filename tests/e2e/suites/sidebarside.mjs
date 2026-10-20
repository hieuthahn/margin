import { readFile } from 'node:fs/promises';
import { chromium, chromePath, allSitesDir, srcDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { ext } from '../harness.mjs';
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
const overlaySrc = (await readFile(`${srcDir}/overlay.js`, 'utf8')).replaceAll('export ', '');
const run = (action) => sw.evaluate(`(async () => { ${overlaySrc}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(':${port}/page')); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id] }); return r.result; })()`);
const box = () => page.evaluate(() => { const r = document.querySelector('margin-sidebar').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }; });

const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html`);
await options.waitForSelector('#side-slot .dd-trigger');
ok('side picker defaults to right', (await options.textContent('#side-slot .dd-text')) === 'Bên phải');
const sizes = await options.$$eval('#side-slot .dd-trigger, #language-slot .dd-trigger', (all) => all.map((e) => Math.round(e.getBoundingClientRect().height)));
ok('side picker matches the language picker height', sizes.length === 2 && sizes[0] === sizes[1], JSON.stringify(sizes));
ok('side picker shows no hint under it', await options.$eval('#side-hint', (e) => e.hidden && !e.textContent));
await options.click('#side-slot .dd-trigger');
await options.click('#side-slot .dd-opt:has-text("Bên trái")');
await options.click('.save');
await options.waitForFunction(() => document.querySelector('.save').disabled);
ok('left is saved', (await sw.evaluate(() => chrome.storage.local.get('sidebarSide'))).sidebarSide === 'left');

const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await run('open'); await page.waitForTimeout(800);
const left = await box();
ok('sidebar opens on the left edge', left.left === 0 && left.width > 300, JSON.stringify(left));
const grip = await page.evaluate(() => document.querySelector('margin-sidebar').hasAttribute('data-side'));
ok('host carries the left side', grip);
await page.mouse.move(left.right - 1, 300); await page.mouse.down(); await page.mouse.move(left.right + 99, 300, { steps: 6 }); await page.mouse.up();
await page.waitForTimeout(200);
const wider = await box();
ok('dragging the right edge widens a left sidebar', wider.width > left.width + 50, JSON.stringify({ before: left.width, after: wider.width }));
await run('close'); await page.waitForTimeout(400);
const hidden = await box();
ok('closed left sidebar slides off the left', hidden.right <= 0, JSON.stringify(hidden));

await sw.evaluate(() => chrome.storage.local.set({ sidebarSide: 'right' }));
await page.waitForTimeout(200);
await run('open'); await page.waitForTimeout(800);
const right = await box();
ok('switching back puts it on the right edge', right.right === 1200, JSON.stringify(right));
await context.close(); server.close();
