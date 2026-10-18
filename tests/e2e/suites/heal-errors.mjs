import { readFile } from 'node:fs/promises';
import { chromium, chromePath, allSitesDir, srcDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
const server = await startMock();
const port = server.address().port;
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true, locale: 'vi-VN',
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const overlaySrc = (await readFile(`${srcDir}/overlay.js`, 'utf8')).replaceAll('export ', '');
const run = (action) => sw.evaluate(`(async () => { ${overlaySrc}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(':${port}/page')); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id] }); return r.result; })()`);
const mgr0 = await context.newPage(); await mgr0.goto('chrome://extensions'); await mgr0.evaluate(() => new Promise((r) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, r)));
const page = await context.newPage();
const logs = []; context.on('page', (p) => p.on('console', (m) => m.type() === 'error' && logs.push(m.text()))); page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && logs.push('page: ' + m.text())); page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await page.goto(`http://127.0.0.1:${port}/page`);
const hosts = () => page.evaluate(() => [...document.querySelectorAll('margin-sidebar')].map((h) => h.hasAttribute('data-open')));

await run('open');
await page.waitForTimeout(800);
ok('one open sidebar before update', JSON.stringify(await hosts()) === '[true]', JSON.stringify(await hosts()));

await page.evaluate(() => document.querySelector('margin-sidebar').setAttribute('data-gen', 'old'));
const old = sw;
const mgr = await context.newPage();
await mgr.goto('chrome://extensions');
await mgr.evaluate(() => new Promise((r) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, r)));
await mgr.evaluate((id) => new Promise((resolve) => chrome.developerPrivate.reload(id, { failQuietly: true }, resolve)), 'ddagmfenmpnjdoaaanejonjeafdoflka');
for (let i = 0; i < 40 && sw === old; i++) { await page.waitForTimeout(250); sw = context.serviceWorkers().find((w) => w !== old) ?? sw; }
if (sw === old) { const st = await mgr.evaluate((id) => new Promise((r) => chrome.developerPrivate.getExtensionInfo(id, r)), 'ddagmfenmpnjdoaaanejonjeafdoflka'); console.log('state', st?.state, st?.disableReasons && JSON.stringify(st.disableReasons)); const p = await context.newPage(); await p.goto('chrome-extension://ddagmfenmpnjdoaaanejonjeafdoflka/options.html').catch((e) => console.log(e.message.split('\n')[0])); await p.waitForTimeout(800); sw = context.serviceWorkers().find((w) => w !== old) ?? sw; }
console.log('new worker', sw !== old);
await page.bringToFront();
await page.waitForTimeout(1500);
ok('after update: still exactly one open sidebar', JSON.stringify(await hosts()) === '[true]', JSON.stringify(await hosts()));
ok('old element replaced by a new one', await page.evaluate(() => !document.querySelector('margin-sidebar[data-gen]')));
await run('toggle');
await page.waitForTimeout(500);
ok('Cmd+E after update closes it', JSON.stringify(await hosts()) === '[false]', JSON.stringify(await hosts()));
await run('toggle');
await page.waitForTimeout(800);
ok('Cmd+E again opens one', JSON.stringify(await hosts()) === '[true]', JSON.stringify(await hosts()));

const page2 = await context.newPage();
await page2.goto(`http://127.0.0.1:${port}/page?b`);
await page2.evaluate(() => { const h = document.createElement('crest-ai-sidebar'); h.setAttribute('data-open', ''); document.documentElement.append(h); });
const run2 = (action) => sw.evaluate(`(async () => { ${overlaySrc}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes('/page?b')); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id] }); return r.result; })()`);
const hosts2 = () => page2.evaluate(() => [...document.querySelectorAll('margin-sidebar')].map((h) => h.hasAttribute('data-open')));
await run2('toggle');
ok('stale open sidebar: toggle closes, no duplicate', JSON.stringify(await hosts2()) === '[]', JSON.stringify(await hosts2()));
await run2('toggle');
await page2.waitForTimeout(800);
ok('then toggle opens exactly one', JSON.stringify(await hosts2()) === '[true]', JSON.stringify(await hosts2()));
const frame = page.frames().find((f) => f.url().includes('panel.html'));
ok('healed panel is live', !!frame && (await frame.$('.preset')) !== null);

await page.waitForTimeout(1500);
const info = await mgr.evaluate((id) => new Promise((r) => chrome.developerPrivate.getExtensionInfo(id, r)), 'ddagmfenmpnjdoaaanejonjeafdoflka');
console.log('RUNTIME ERRORS', JSON.stringify((info.runtimeErrors ?? []).map((e) => [e.message, e.source, e.contextUrl, e.stackTrace?.[0]?.lineNumber]), null, 1));
console.log('MANIFEST ERRORS', JSON.stringify(info.manifestErrors ?? []));
console.log('CONSOLE', logs.join('\n'));
await context.close(); server.close();
