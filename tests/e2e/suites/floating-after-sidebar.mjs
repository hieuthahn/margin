import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?floatafter`);
await page.bringToFront();
const id = await h.tabIdOf('/page?floatafter');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`));
await new Promise((resolve) => setTimeout(resolve, 1000));

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await new Promise((resolve) => setTimeout(resolve, 500));
await h.toggle(id);
const closed = await h.waitFor(async () => !(await h.sidePanelFor(id)), 3000);
ok('a toolbar click after switching to Floating closes the side panel still shown', closed === true);
const disabled = await h.waitFor(async () => (await h.panelState(id)).enabled === false, 3000);
ok('closing it in Floating mode disables the tab side panel, so a cold worker cannot reopen it', disabled === true, JSON.stringify(await h.panelState(id)));

const opensBefore = await sw.evaluate(() => globalThis.openCalls.length);
await h.toggle(id);
const overlay = await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'), null, { timeout: 5000 }).then(() => true, () => false);
ok('the next toolbar click opens the overlay, not the side panel left enabled', overlay && await sw.evaluate(() => globalThis.openCalls.length) === opensBefore);
await h.close();
process.exit(0);
