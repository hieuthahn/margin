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
await h.close();
process.exit(0);
