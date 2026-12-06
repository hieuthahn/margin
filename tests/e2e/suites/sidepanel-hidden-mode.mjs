import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?hiddenmode`);
await page.bringToFront();
const id = await h.tabIdOf('/page?hiddenmode');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, `document.readyState === 'complete'`));
await new Promise((resolve) => setTimeout(resolve, 500));

const showAs = (visibility) => h.evalIn(session, `(() => {
  Object.defineProperty(document, 'visibilityState', { value: '${visibility}', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
})()`);
await showAs('visible');
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
const shownDisabled = await h.waitFor(async () => (await h.panelState(id)).enabled === false, 3000);
ok('switching to Floating keeps a shown side panel enabled', shownDisabled === false);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
await h.waitFor(async () => (await h.panelState(id)).enabled);
await showAs('hidden');
await new Promise((resolve) => setTimeout(resolve, 300));
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
const disabled = await h.waitFor(async () => (await h.panelState(id)).enabled === false, 3000);
ok('switching to Floating disables a side panel that Ardia only hid, so the toolbar opens the overlay', disabled === true, JSON.stringify(await h.panelState(id)));
await h.toggle(id);
const overlay = await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'), null, { timeout: 5000 }).then(() => true, () => false);
ok('the next toolbar click there opens the overlay', overlay);
await h.close();
process.exit(0);
