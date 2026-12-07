import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port, browser } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?reopensync`);
await page.bringToFront();
const id = await h.tabIdOf('/page?reopensync');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, `Boolean(document.getElementById('more-chip')?.title)`));
await new Promise((resolve) => setTimeout(resolve, 800));
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await new Promise((resolve) => setTimeout(resolve, 800));

await sw.evaluate((tab) => {
  const read = chrome.sidePanel.getOptions.bind(chrome.sidePanel);
  globalThis.optionsHeld = new Promise((resolve) => {
    globalThis.releaseOptions = resolve;
  });
  globalThis.optionsAsked = false;
  chrome.sidePanel.getOptions = async (options) => {
    if (options.tabId === tab && globalThis.optionsHeld) {
      globalThis.optionsAsked = true;
      await globalThis.optionsHeld;
    }

    return read(options);
  };
}, id);
await browser.send('Target.closeTarget', { targetId: panel.targetId });
const asked = await h.waitFor(() => sw.evaluate(() => globalThis.optionsAsked), 5000);
await h.nativeOpen(id);
await h.waitFor(() => sw.evaluate((tab) => chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }).then((contexts) => contexts.some((context) => context.documentUrl.includes(`tab=${tab}`))), id), 3000);
await sw.evaluate(() => {
  globalThis.optionsHeld = null;
  globalThis.releaseOptions();
});
ok('the sync reads the tab options after the side panel closes', asked === true);
await new Promise((resolve) => setTimeout(resolve, 3000));
ok('a side panel reopened from the browser while the sync reads the options stays open', Boolean(await h.sidePanelFor(id)) && (await h.panelState(id)).enabled === true, JSON.stringify(await h.panelState(id)));
await h.close();
process.exit(0);
