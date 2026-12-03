import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { ok, overlaySource } from '../harness.mjs';

const server = await startMock(); const port = server.address().port;
const context = await chromium.launchPersistentContext('', { executablePath: chromePath, headless: true, locale: 'vi-VN', viewport: { width: 1100, height: 800 }, args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
let [sw] = context.serviceWorkers(); sw ??= await context.waitForEvent('serviceworker');
await sw.evaluate((base) => chrome.storage.local.set({ providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: [] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' }, browserTools: [] }), `http://127.0.0.1:${port}/v1`);
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await sw.evaluate(`(async () => { ${overlaySource}; const [tab] = (await chrome.tabs.query({})).filter((t) => (t.url ?? "").includes('/page')); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); })()`);
const panel = await (await page.waitForEvent('frameattached', { predicate: (frame) => frame.url().includes('panel.html'), timeout: 5000 }).catch(() => null)) ?? page.frames().find((frame) => frame.url().includes('panel.html'));
await panel.waitForSelector('.preset');
await page.waitForTimeout(800);

const selectionChips = () => panel.$$eval('.context-chip.is-selection', (chips) => chips.map((chip) => chip.textContent));
const pageChipOff = () => panel.$eval('.context-chip[data-id="active-page"]', (chip) => chip.classList.contains('is-off'));
const exclude = async () => {
  await panel.click('.context-chip[data-id="active-page"] .context-remove');
  await panel.waitForSelector('.context-chip[data-id="active-page"].is-off', { timeout: 3000 });
};
const include = async () => {
  await panel.click('.context-chip[data-id="active-page"] .context-include');
  await panel.waitForSelector('.context-chip[data-id="active-page"]:not(.is-off)', { timeout: 3000 });
};

await exclude();
ok('the page chip is off before selecting', await pageChipOff());
await include();
await page.waitForTimeout(900);
ok('re-including with nothing selected attaches no selection', (await selectionChips()).length === 0, JSON.stringify(await selectionChips()));

await exclude();
await page.evaluate(() => { const range = document.createRange(); range.selectNodeContents(document.querySelectorAll('p')[3]); getSelection().removeAllRanges(); getSelection().addRange(range); });
await page.waitForTimeout(900);
ok('an excluded page attaches no selection', (await selectionChips()).length === 0, JSON.stringify(await selectionChips()));
await include();
ok('the page chip is back on after include', !await pageChipOff());
await panel.waitForSelector('.context-chip.is-selection', { timeout: 3000 }).catch(() => {});
ok('re-including the page attaches the selection still on screen', (await selectionChips()).length === 1, JSON.stringify(await selectionChips()));
await context.close(); server.close();
