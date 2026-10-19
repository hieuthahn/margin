import { chromium, chromePath, allSitesDir } from '../paths.mjs';
const ext = 'ddagmfenmpnjdoaaanejonjeafdoflka';
const context = await chromium.launchPersistentContext('', { executablePath: chromePath, headless: true, locale: 'vi-VN', colorScheme: 'dark', viewport: { width: 640, height: 700 }, args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
let [sw] = context.serviceWorkers(); sw ??= await context.waitForEvent('serviceworker');
const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#general`); await opt.waitForSelector('#language');
for (const id of ['#language', '#ui-language']) {
  await opt.locator(id).scrollIntoViewIfNeeded();
  await opt.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); window.scrollBy(0, r.bottom - window.innerHeight + 20); }, id);
  await opt.click(id); await opt.waitForTimeout(300);
  const g = await opt.evaluate((s) => { const t = document.querySelector(`${s} .dd-trigger`).getBoundingClientRect(); const p = document.querySelector('.dd-pop:popover-open'); const r = p.getBoundingClientRect(); return { side: p.dataset.side, gap: p.dataset.side === 'top' ? t.top - r.bottom : r.top - t.bottom }; }, id);
  console.log(Math.abs(g.gap - 4) < 1.5 ? 'PASS' : 'FAIL', id, JSON.stringify(g));
  if (id === '#language') await opt.screenshot({ path: 'ddgap.png' });
  await opt.keyboard.press('Escape');
}
await context.close();
