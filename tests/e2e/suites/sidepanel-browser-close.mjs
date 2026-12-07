import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port, browser } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?browserclose`);
await page.bringToFront();
const id = await h.tabIdOf('/page?browserclose');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`));
await new Promise((resolve) => setTimeout(resolve, 800));
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await new Promise((resolve) => setTimeout(resolve, 800));

await browser.send('Target.closeTarget', { targetId: panel.targetId });
const closed = await h.waitFor(async () => !(await h.sidePanelFor(id)), 3000);
ok('the browser closes the side panel without the panel announcing it', closed === true);
const disabled = await h.waitFor(async () => (await h.panelState(id)).enabled === false, 5000);
ok('closing a side panel from the browser in Floating mode disables the tab side panel', disabled === true, JSON.stringify(await h.panelState(id)));

await h.nativeOpen(id);
await new Promise((resolve) => setTimeout(resolve, 1000));
ok('sidePanel.open from a gesture, the call a cold worker makes first, opens no side panel there', !(await h.sidePanelFor(id)));
await h.toggle(id);
const overlay = await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'), null, { timeout: 5000 }).then(() => true, () => false);
ok('the toolbar click there opens the overlay', overlay);
await h.close();
process.exit(0);
