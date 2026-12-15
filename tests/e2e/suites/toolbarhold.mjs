import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { ext, ok } from '../harness.mjs';

const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true, locale: 'vi-VN', viewport: { width: 420, height: 800 },
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
await context.addInitScript(() => {
  globalThis.settingsX = [];
  const sample = () => {
    const button = document.getElementById('open-options');
    if (button && button.getBoundingClientRect().width) {
      globalThis.settingsX.push(Math.round(button.getBoundingClientRect().left));
    }
    if (performance.now() < 3000) {
      requestAnimationFrame(sample);
    }
  };
  requestAnimationFrame(sample);
});
const sourceId = await sw.evaluate(async () => (await chrome.tabs.create({ url: 'about:blank', active: false })).id);
for (const query of [`tab=${sourceId}`, `embedded=1&tab=${sourceId}`]) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(`chrome-extension://${ext}/panel.html?${query}`);
  await page.waitForSelector('#mode-switch');
  await page.waitForTimeout(800);
  const xs = await page.evaluate(() => globalThis.settingsX);
  ok(`settings button holds its place from first paint (${query})`, xs.length > 0 && new Set(xs).size === 1, JSON.stringify([...new Set(xs)]));
  await page.close();
}
await context.close();
