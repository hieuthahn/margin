import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { ext } from '../harness.mjs';
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

/**
 * Open the options page under a time zone and browser language, and read what Margin picked.
 * @param {string} zone
 * @param {string} lang
 * @returns {Promise<{ ui: string, answer: string, zone: string }>}
 */
async function pick (zone, lang) {
  const context = await chromium.launchPersistentContext('', { executablePath: chromePath, headless: true, locale: lang, env: { ...process.env, TZ: zone }, args: [`--lang=${lang}`, `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  await page.goto(`chrome-extension://${ext}/options.html`);
  await page.waitForSelector('#language-slot .dd-text');
  const result = { ui: await page.evaluate(() => document.documentElement.lang), answer: await page.textContent('#language-slot .dd-text'), zone: await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone) };
  await context.close();

  return result;
}

const vietnam = await pick('Asia/Ho_Chi_Minh', 'en-US');
ok('a Vietnam clock with an English browser gets Vietnamese', vietnam.ui === 'vi' && vietnam.answer.includes('Tiếng Việt'), JSON.stringify(vietnam));
const newYork = await pick('America/New_York', 'en-US');
ok('a region with no mapped language follows the browser', newYork.ui === 'en' && newYork.answer.includes('English'), JSON.stringify(newYork));
const tokyo = await pick('Asia/Tokyo', 'vi-VN');
ok('a region without an interface translation falls back to the browser for the interface', tokyo.ui === 'vi', JSON.stringify(tokyo));
ok('the answer language still follows the region first', tokyo.answer.includes('日本語'), JSON.stringify(tokyo));
