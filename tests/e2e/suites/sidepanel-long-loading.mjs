import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port, browser } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?longloading`);
await page.bringToFront();
const id = await h.tabIdOf('/page?longloading');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`));
await new Promise((resolve) => setTimeout(resolve, 800));
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await new Promise((resolve) => setTimeout(resolve, 800));

await browser.send('Debugger.enable', {}, session);
await browser.send('Debugger.setInstrumentationBreakpoint', { instrumentation: 'beforeScriptExecution' }, session);
await browser.send('Page.reload', {}, session);
await new Promise((resolve) => setTimeout(resolve, 33000));
const booted = await Promise.race([h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`).catch(() => false), new Promise((resolve) => setTimeout(resolve, 300, false))]);
await browser.send('Target.closeTarget', { targetId: (await h.sidePanelFor(id)).targetId });
ok('the side panel closes while it still loads, after loading for more than 30 seconds', booted === false && await h.waitFor(async () => !(await h.sidePanelFor(id)), 3000) === true);
const disabled = await h.waitFor(async () => (await h.panelState(id)).enabled === false, 12000);
ok('closing a side panel that loaded for more than 30 seconds in Floating mode disables the tab side panel', disabled === true, JSON.stringify(await h.panelState(id)));
await h.close();
process.exit(0);
