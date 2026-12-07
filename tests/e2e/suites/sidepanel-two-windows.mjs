import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port, browser } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?twowinA`);
await page.bringToFront();
const id = await h.tabIdOf('/page?twowinA');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`));
await new Promise((resolve) => setTimeout(resolve, 800));

await sw.evaluate((url) => chrome.windows.create({ url, focused: true }), `http://127.0.0.1:${port}/page?twowinB`);
await h.waitFor(() => h.tabIdOf('/page?twowinB'));
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await new Promise((resolve) => setTimeout(resolve, 800));
await browser.send('Target.closeTarget', { targetId: panel.targetId });
await h.waitFor(async () => !(await h.sidePanelFor(id)), 3000);
await new Promise((resolve) => setTimeout(resolve, 2500));
ok('closing the side panel of a tab in another window in Floating mode disables it', (await h.panelState(id)).enabled === false, JSON.stringify(await h.panelState(id)));

await page.bringToFront();
const opensBefore = await sw.evaluate(() => globalThis.openCalls.length);
await h.toggle(id);
const overlay = await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'), null, { timeout: 5000 }).then(() => true, () => false);
ok('the toolbar click on that tab opens the overlay, not the side panel', overlay && await sw.evaluate(() => globalThis.openCalls.length) === opensBefore && !(await h.sidePanelFor(id)));
await h.close();
process.exit(0);
