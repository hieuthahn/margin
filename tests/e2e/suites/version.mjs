import { readFile } from 'node:fs/promises';
import { chromium, chromePath, allSitesDir, srcDir } from '../paths.mjs';
import { ext } from '../harness.mjs';
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true, locale: 'vi-VN', viewport: { width: 1200, height: 800 },
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const { version: manifestVersion } = JSON.parse(await readFile(`${srcDir}/manifest.json`, 'utf8'));
const { version: packageVersion } = JSON.parse(await readFile(`${srcDir}/../package.json`, 'utf8'));
ok('package.json and manifest share one version', packageVersion === manifestVersion, JSON.stringify({ packageVersion, manifestVersion }));

const versionLine = async (url) => {
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('app-version')?.textContent);
  const line = await page.$eval('.about-version', (e) => ({ text: e.textContent.replace(/\s+/g, ' ').trim(), visible: e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility !== 'hidden' }));
  await page.close();

  return line;
};
const standalone = await versionLine(`chrome-extension://${ext}/options.html#general`);
ok('settings shows the loaded version', standalone.text === `Phiên bản ${manifestVersion}`, JSON.stringify(standalone));
ok('version line is visible', standalone.visible);
const runtimeVersion = await sw.evaluate(() => chrome.runtime.getManifest().version);
ok('shown version equals the running extension version', standalone.text.endsWith(runtimeVersion), runtimeVersion);
const embedded = await versionLine(`chrome-extension://${ext}/options.html?embedded=1#general`);
ok('version line stays visible when settings open inside the panel', embedded.visible && embedded.text === standalone.text, JSON.stringify(embedded));
await context.close();
