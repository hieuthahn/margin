import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, cond) => console.log(cond ? 'PASS' : 'FAIL', label);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const url = (slug) => `http://127.0.0.1:${port}/page?${slug}`;
const openPanel = async (tabId) => {
  await h.waitFor(async () => (await h.panelState(tabId)).enabled);
  await h.nativeOpen(tabId);
  const panel = await h.waitFor(() => h.sidePanelFor(tabId));
  const session = await h.attach(panel.targetId);
  await h.waitFor(() => h.evalIn(session, "Boolean(document.getElementById('more-chip')?.title)"));

  return session;
};
const visible = (session) => h.evalIn(session, "document.visibilityState === 'visible'").catch(() => false);
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(url('lifecycle'));
const id = await h.tabIdOf('?lifecycle');
const first = await openPanel(id);
const other = await sw.evaluate(async (url) => (await chrome.windows.create({ url, focused: true })).tabs[0].id, url('separate'));
const second = await openPanel(other);
await page.bringToFront();
ok('each window has its own visible panel', await visible(first) && await visible(second));

await h.pressKey(first, { key: 'm', code: 'KeyM', keyCode: 77, alt: true });
ok('the panel shortcut closes the active panel', await h.waitFor(async () => !(await h.sidePanelFor(id))));
await pause(500);
ok('closing in one window leaves the other window alone', await visible(second));

await openPanel(id);
const opens = await sw.evaluate(async (tabId) => {
  const tab = await chrome.tabs.get(tabId);
  chrome.action.onClicked.dispatch(tab);
  chrome.commands.onCommand.dispatch('_execute_action', tab);

  return globalThis.openCalls.length;
}, id);
ok('an icon click followed immediately by the shortcut requests one reopen', opens === 1);
if (opens === 1) {
  await h.grantOpen(0);
  await pause(500);
  ok('the reopened panel stays visible', Boolean(await h.sidePanelFor(id)));
}

const orphan = await openPanel(id);
await sw.evaluate(async (tabId) => {
  const { windowId } = await chrome.tabs.get(tabId);
  chrome.tabs.onRemoved.dispatch(tabId, { windowId, isWindowClosing: false });
}, id);
ok('a panel that outlives its removed tab closes itself', await h.waitFor(async () => !(await visible(orphan)), 2000));
await h.close();
process.exit(0);
