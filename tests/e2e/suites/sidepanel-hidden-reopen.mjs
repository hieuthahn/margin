import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?hidden`);
await page.bringToFront();
const id = await h.tabIdOf('/page?hidden');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, `Boolean(document.getElementById('close-panel')) && document.readyState === 'complete'`));
await new Promise((resolve) => setTimeout(resolve, 500));

const showAs = (visibility) => h.evalIn(session, `(() => {
  Object.defineProperty(document, 'visibilityState', { value: '${visibility}', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
})()`);
await h.evalIn(session, `window.close = () => { window.closeCalls = (window.closeCalls ?? 0) + 1; }`);
await showAs('visible');
await new Promise((resolve) => setTimeout(resolve, 300));
await sw.evaluate(() => {
  globalThis.refused = [];
  chrome.sidePanel.close = async ({ tabId }) => {
    globalThis.refused.push(tabId);
    throw new Error('Native close refused');
  };
});
const opensWhileShown = await sw.evaluate(() => globalThis.openCalls.length);
await h.toggle(id);
const closedFromToolbar = await h.waitFor(() => h.evalIn(session, 'window.closeCalls === 1'), 2000);
ok('the browser refused the native close for the shown tab', await sw.evaluate((tab) => globalThis.refused.length === 1 && globalThis.refused[0] === tab, id));
ok('a toolbar click on a shown side panel closes it instead of opening another', closedFromToolbar && await sw.evaluate(() => globalThis.openCalls.length) === opensWhileShown);

await h.evalIn(session, `document.getElementById('close-panel').click()`);
await showAs('hidden');
await new Promise((resolve) => setTimeout(resolve, 300));
const before = await sw.evaluate(() => globalThis.openCalls.length);
await h.toggle(id);
const reopened = await h.waitFor(() => sw.evaluate((count) => globalThis.openCalls.length > count && globalThis.openCalls.at(-1).options.tabId, before), 2000);
ok('a toolbar click reopens a side panel that its close button only hid, as Ardia does', reopened === id, JSON.stringify(reopened));

await sw.evaluate(() => globalThis.openCalls.at(-1).resolve());
await showAs('visible');
await new Promise((resolve) => setTimeout(resolve, 300));
await h.evalIn(session, `document.getElementById('close-panel').click()`);
await showAs('hidden');
await new Promise((resolve) => setTimeout(resolve, 300));
const beforeAgain = await sw.evaluate(() => globalThis.openCalls.length);
await h.toggle(id);
const reopenedAgain = await h.waitFor(() => sw.evaluate((count) => globalThis.openCalls.length > count, beforeAgain), 2000);
ok('a toolbar click reopens a hidden side panel again right after it showed once more', reopenedAgain === true);
await h.close();
process.exit(0);
