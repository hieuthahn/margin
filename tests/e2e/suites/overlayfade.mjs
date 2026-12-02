import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { overlaySource } from '../harness.mjs';

const server = await startMock();
const port = server.address().port;
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true,
  locale: 'vi-VN',
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const run = (action) => sw.evaluate(`(async () => { ${overlaySource}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(':${port}/page')); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [${JSON.stringify(action)}, tab.id, await mintPanelToken(tab.id)] }); return r.result; })()`);
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
const hostStyle = () => page.evaluate(() => {
  const style = getComputedStyle(document.querySelector('margin-sidebar'));

  return { transform: style.transform, transition: style.transitionProperty, opacity: style.opacity };
});

await run('open');
await page.waitForTimeout(500);
const open = await hostStyle();
ok('open overlay has no transform and fades only', open.transform === 'none' && !/transform|all/.test(open.transition) && open.opacity === '1', JSON.stringify(open));
await run('close');
await page.waitForTimeout(400);
const closed = await hostStyle();
ok('closed overlay has no transform and fades only', closed.transform === 'none' && !/transform|all/.test(closed.transition) && closed.opacity === '0', JSON.stringify(closed));
await context.close();
server.close();
