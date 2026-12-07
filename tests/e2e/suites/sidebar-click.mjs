import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?click`);
await page.bringToFront();
const id = await h.tabIdOf('/page?click');
await h.waitFor(async () => (await h.panelState(id)).enabled);
const state = await h.panelState(id);
ok('Sidebar mode keeps the toolbar click with the worker, since Ardia ignores openPanelOnActionClick', state.enabled && state.openOnClick === false, JSON.stringify(state));
const calledAtOnce = await sw.evaluate(async (tab) => {
  const before = globalThis.openCalls.length;
  chrome.action.onClicked.dispatch(await chrome.tabs.get(tab));

  return globalThis.openCalls.length - before === 1 && globalThis.openCalls.at(-1).options.tabId === tab;
}, id);
ok('a toolbar click in Sidebar mode calls sidePanel.open before any await, keeping the gesture', calledAtOnce);
await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length - 1));
ok('the toolbar click opens the tab side panel', Boolean(await h.waitFor(() => h.sidePanelFor(id))));

const twice = await context.newPage();
await twice.goto(`http://127.0.0.1:${port}/page?twice`);
await twice.bringToFront();
const twiceId = await h.tabIdOf('/page?twice');
await h.waitFor(async () => (await h.panelState(twiceId)).enabled);
const firstOpen = await sw.evaluate(() => globalThis.openCalls.length);
await h.toggle(twiceId);
await h.grantOpen(firstOpen, { clickAfter: twiceId });
ok('a second click before the side panel connects opens nothing more', await sw.evaluate(() => globalThis.openCalls.length) === firstOpen + 1);
const opened = await h.waitFor(() => h.sidePanelFor(twiceId), 3000);
const closedAgain = await h.waitFor(async () => !(await h.sidePanelFor(twiceId)), 6000);
ok('a second click before the side panel connects closes it once it connects', Boolean(opened) && closedAgain === true);
await h.toggle(twiceId);
await h.grantOpen(firstOpen + 1);
ok('a third click opens the side panel again', Boolean(await h.waitFor(() => h.sidePanelFor(twiceId))));

const quick = await context.newPage();
await quick.goto(`http://127.0.0.1:${port}/page?quick`);
await quick.bringToFront();
const quickId = await h.tabIdOf('/page?quick');
await h.waitFor(async () => (await h.panelState(quickId)).enabled);
const quickOpen = await sw.evaluate(() => globalThis.openCalls.length);
await sw.evaluate(async (tab) => {
  const target = await chrome.tabs.get(tab);
  chrome.action.onClicked.dispatch(target);
  chrome.action.onClicked.dispatch(target);
}, quickId);
ok('a double click before the browser shows the side panel asks for one open', await sw.evaluate(() => globalThis.openCalls.length) === quickOpen + 1);
await h.grantOpen(quickOpen);
const quickShown = await h.waitFor(() => h.sidePanelFor(quickId), 3000);
ok('a double click before the browser shows the side panel leaves it closed once it connects', Boolean(quickShown) && await h.waitFor(async () => !(await h.sidePanelFor(quickId)), 6000) === true);

const fresh = await context.newPage();
await fresh.goto(`http://127.0.0.1:${port}/page?fresh`);
await fresh.bringToFront();
const freshId = await h.tabIdOf('/page?fresh');
await h.waitFor(async () => (await h.panelState(freshId)).enabled);
const freshOpen = await sw.evaluate(async (tab) => {
  await chrome.sidePanel.setOptions({ tabId: tab, enabled: false });
  const before = globalThis.openCalls.length;
  chrome.action.onClicked.dispatch(await chrome.tabs.get(tab));

  return before;
}, freshId);
await h.grantOpen(freshOpen);
ok('the first click or shortcut on a tab whose side panel is not enabled yet opens the panel', Boolean(await h.waitFor(() => h.sidePanelFor(freshId))), JSON.stringify(await h.panelState(freshId)));
await h.close();
process.exit(0);
