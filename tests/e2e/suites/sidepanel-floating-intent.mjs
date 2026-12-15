import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { sw } = h;
const ok = (label, condition) => console.log(condition ? 'PASS' : 'FAIL', label);
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
const id = await h.tabIdOf('/options.html');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const session = await h.attach((await h.waitFor(() => h.sidePanelFor(id))).targetId);
await h.waitFor(() => h.evalIn(session, 'Boolean(document.getElementById("more-chip")?.title)'));
await h.evalIn(session, 'window.close = ((close) => () => setTimeout(close, 350))(window.close.bind(window))');
await sw.evaluate(async (tabId) => {
  const tab = await chrome.tabs.get(tabId);
  chrome.action.onClicked.dispatch(tab);
  chrome.commands.onCommand.dispatch('_execute_action', tab);
}, id);
await h.grantOpen(0);
await new Promise((resolve) => setTimeout(resolve, 750));
const panel = await h.sidePanelFor(id);
ok('Floating keeps a newer shortcut open when the old document closes late', panel && await h.evalIn(await h.attach(panel.targetId), 'document.visibilityState === "visible"'));
await h.toggle(id);
ok('the next toolbar click closes that same document without a phantom open', await h.waitFor(async () => !await h.sidePanelFor(id)) && await sw.evaluate(() => globalThis.openCalls.length === 1));
await h.close();
process.exit(0);
