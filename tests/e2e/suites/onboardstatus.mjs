import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { ext, ok } from '../harness.mjs';

const server = await startMock();
const port = server.address().port;
const context = await chromium.launchPersistentContext('', { executablePath: chromePath, headless: true, locale: 'vi-VN', viewport: { width: 900, height: 1000 }, args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
await context.addInitScript(() => {
  globalThis.LanguageModel = {
    availability: async () => 'downloadable',
    create: () => new Promise(() => {}),
  };
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
await sw.evaluate((base) => chrome.storage.local.set({ browserTools: [], devGeminiBase: base }), `http://127.0.0.1:${port}/v1`);
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await page.evaluate((src) => { const frame = document.createElement('iframe'); frame.src = src; frame.id = 'crest'; frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(frame); }, `chrome-extension://${ext}/panel.html?embedded=1&tab=1`);
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('#onboard:not([hidden]) .onboard-progress', { state: 'attached' });
const card = await panel.$eval('.onboard-progress', (progress) => {
  const door = progress.closest('.onboard-door');
  const status = door.querySelector('.onboard-status');
  const names = (progress.getAttribute('aria-labelledby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '');

  return { role: status?.getAttribute('role') ?? '', live: status?.getAttribute('aria-live') ?? '', progressName: names.join(' ') || progress.getAttribute('aria-label') || '' };
});
ok('the on-device download status is a status region', card.role === 'status' || card.live === 'polite', JSON.stringify(card));
ok('the download progress bar has a name', card.progressName.trim().length > 0, JSON.stringify(card));
await context.close(); server.close();
