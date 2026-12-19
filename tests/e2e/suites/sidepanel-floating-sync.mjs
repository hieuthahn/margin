import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port, helper } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const booted = async (tabId) => {
  const target = await h.waitFor(() => h.sidePanelFor(tabId));
  const session = await h.attach(target.targetId);
  await h.waitFor(() => h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`));

  return session;
};

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const settingsId = await h.tabIdOf('/options.html');
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?floatsync`);
await page.bringToFront();
const id = await h.tabIdOf('/page?floatsync');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const session = await booted(id);
await pause(800);
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await pause(800);

await h.evalIn(session, `window.marker = 1; location.reload()`);
await pause(2500);
const fresh = await h.sidePanelFor(id);
const freshSession = fresh && await h.attach(fresh.targetId);
ok('the side panel really reloaded', Boolean(freshSession) && await h.evalIn(freshSession, 'window.marker === undefined'));
const reloaded = await h.sidePanelFor(id);
ok('a side panel that reloads itself in Floating mode stays open', Boolean(reloaded) && (await h.panelState(id)).enabled === true, JSON.stringify(await h.panelState(id)));

await helper.bringToFront();
await h.toggle(settingsId);
await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length) - 1);
await booted(settingsId);
await page.bringToFront();
await pause(800);
await h.toggle(id);
const closedA = await h.waitFor(async () => !(await h.sidePanelFor(id)), 3000);
ok('the toolbar click closes the side panel of the page that can host the overlay', closedA === true);
await pause(1500);
ok('closing a side panel in Floating mode keeps the panel of a page that cannot host the overlay', Boolean(await h.sidePanelFor(settingsId)), JSON.stringify((await h.sidePanels()).map((info) => info.url)));
await h.close();
process.exit(0);
