import { launchSidePanel } from '../sidepanel.mjs';
const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?wake`);
await page.bringToFront();
const id = await h.tabIdOf('/page?wake');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.toggle(id);
await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length) - 1);
ok('the Sidebar mode panel opens', Boolean(await h.waitFor(() => h.sidePanelFor(id))));
await pause(1500);

for (const round of [1, 2, 3]) {
  ok(`round ${round}: the service worker is stopped`, await h.stopWorker());
  await page.evaluate((n) => history.pushState({}, '', `?wake&route=${n}`), round);
  await pause(2000);
  ok(`round ${round}: a page route change that wakes the worker leaves the panel open`, Boolean(await h.sidePanelFor(id)), JSON.stringify(await h.panelState(id)));
}
await h.close();
process.exit(0);
