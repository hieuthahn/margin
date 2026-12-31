import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { ok } from '../harness.mjs';
import { canHostOverlay } from '../../../src/overlay-hosts.js';

const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true,
  args: [`--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');

const cases = [
  ['https://addons.mozilla.org', false],
  ['https://addons.mozilla.org/', false],
  ['https://addons.mozilla.org/en-US/firefox/addon/margin/', false],
  ['https://addons.mozilla.org.example.com/page', true],
  ['https://chromewebstore.google.com/detail/margin', false],
  ['https://chrome.google.com/webstore/detail/margin', false],
  ['https://example.com/article', true],
  ['about:debugging', false],
];

const results = await sw.evaluate(`(() => {
  ${canHostOverlay};
  const inputs = ${JSON.stringify(cases.map(([url]) => url))};
  return inputs.map((url) => canHostOverlay(url));
})()`);

for (const [index, [url, expected]] of cases.entries()) {
  ok(`canHostOverlay(${url}) is ${expected}`, results[index] === expected, String(results[index]));
}

await context.close();
