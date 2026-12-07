import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port, browser } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?slowreload`);
await page.bringToFront();
const id = await h.tabIdOf('/page?slowreload');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`));
await new Promise((resolve) => setTimeout(resolve, 800));
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await new Promise((resolve) => setTimeout(resolve, 800));

await browser.send('Emulation.setCPUThrottlingRate', { rate: 40 }, session);
const started = Date.now();
await h.evalIn(session, 'setTimeout(() => location.reload())');
await h.waitFor(async () => {
  const fresh = await h.sidePanelFor(id);

  return fresh && await Promise.race([h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`).catch(() => false), new Promise((resolve) => setTimeout(resolve, 1000, false))]);
}, 15000);
const booted = Date.now() - started;
await new Promise((resolve) => setTimeout(resolve, 2000));
ok('a side panel that reloads slower than the grace in Floating mode stays open', Boolean(await h.sidePanelFor(id)) && (await h.panelState(id)).enabled === true, `boot ${booted} ms ${JSON.stringify(await h.panelState(id))}`);
await h.close();
process.exit(0);
