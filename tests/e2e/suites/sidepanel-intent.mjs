import { launchSidePanel } from '../sidepanel.mjs';
import { ext } from '../harness.mjs';

const h = await launchSidePanel();
const { sw, context, port } = h;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ok = (label, condition) => console.log(condition ? 'PASS' : 'FAIL', label);
const visible = async (id) => {
  const panel = await h.sidePanelFor(id);

  return Boolean(panel) && h.evalIn(await h.attach(panel.targetId), 'document.visibilityState === "visible"').catch(() => false);
};
const tab = async (slug) => {
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}/page?${slug}`);
  const id = await h.tabIdOf(`?${slug}`);
  await h.waitFor(async () => (await h.panelState(id)).enabled);

  return { id, page };
};
const ready = async (id) => {
  const target = await h.waitFor(() => h.sidePanelFor(id));
  const session = await h.attach(target.targetId);
  await h.waitFor(() => h.evalIn(session, 'Boolean(document.getElementById("more-chip")?.title)'));

  return session;
};
const twice = (id) => sw.evaluate(async (tabId) => {
  const target = await chrome.tabs.get(tabId);
  chrome.action.onClicked.dispatch(target);
  chrome.commands.onCommand.dispatch('_execute_action', target);
}, id);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const first = await tab('first');
await h.nativeOpen(first.id);
const session = await ready(first.id);
await h.evalIn(session, 'window.close = ((close) => () => setTimeout(close, 350))(window.close.bind(window))');
await twice(first.id);
await h.grantOpen(0);
await pause(850);
ok('a delayed panel close cannot undo a shortcut reopen on the same tab', await visible(first.id));

const b = await tab('newer');
const a = await tab('slower');
await twice(a.id);
await b.page.bringToFront();
await h.toggle(b.id);
await h.grantOpen(2);
await ready(b.id);
ok('the newer tab opens while the first is still loading', await visible(b.id));
await sw.evaluate(() => {
  const close = chrome.sidePanel.close.bind(chrome.sidePanel);
  globalThis.nativeCloses = [];
  chrome.sidePanel.close = (options) => {
    globalThis.nativeCloses.push(options.tabId);

    return close(options);
  };
});
await h.grantOpen(1);
await a.page.bringToFront();
await pause(750);
await b.page.bringToFront();
await pause(650);
ok('cancelling a slow open leaves that panel closed', !(await h.sidePanelFor(a.id)));
ok('a late cancellation dismisses its own document without closing the Ardia window sidebar', await sw.evaluate((id) => !globalThis.nativeCloses.includes(id), a.id));
ok('a late cancellation never closes an older sibling through the window-wide Ardia API', await sw.evaluate(() => globalThis.nativeCloses.length === 0));
ok('a late registration respects the earlier cancellation time', await visible(b.id));

const source = await tab('return');
const chat = await context.newPage();
await chat.goto(`chrome-extension://${ext}/panel.html?source=${source.id}`);
await chat.waitForFunction(() => Boolean(document.getElementById('more-chip')?.title));
const closing = await tab('closing');
await h.nativeOpen(closing.id);
await ready(closing.id);
await sw.evaluate(() => {
  const read = chrome.runtime.getContexts.bind(chrome.runtime);
  const held = new Promise((resolve) => { globalThis.releaseList = resolve; });
  chrome.runtime.getContexts = async (filter) => {
    globalThis.requestedList = true;
    await held;

    return read(filter);
  };
});
await h.toggle(closing.id);
ok('the old close is waiting for the panel list', await h.waitFor(() => sw.evaluate(() => globalThis.requestedList)));
await chat.bringToFront();
await chat.evaluate(() => {
  const open = chrome.sidePanel.open.bind(chrome.sidePanel);
  chrome.sidePanel.open = async (options) => {
    const { active } = await chrome.tabs.get(options.tabId);
    await chrome.storage.session.set({ activeWhenOpening: active });

    return open(options);
  };
});
await chat.keyboard.press('Alt+m');
await ready(source.id);
ok('returning from a chat tab opens its source panel', await h.waitFor(() => visible(source.id)));
ok('the shortcut activates the source before asking Ardia to show its panel', await sw.evaluate(async () => (await chrome.storage.session.get('activeWhenOpening')).activeWhenOpening));
await sw.evaluate(() => globalThis.releaseList());
await pause(800);
ok('a late close respects a return from a chat tab', await visible(source.id));
const other = await tab('icon-return');
const standalone = await context.newPage();
await standalone.goto(`chrome-extension://${ext}/panel.html?source=${other.id}`);
const chatId = await h.tabIdOf('panel.html?source=' + other.id);
const index = await sw.evaluate(() => globalThis.openCalls.length);
await h.toggle(chatId);
const asked = await h.waitFor(() => sw.evaluate((i) => globalThis.openCalls[i]?.options.tabId, index));
ok('the icon activates its source before asking Ardia to show its panel', asked === other.id && await sw.evaluate(async (id) => (await chrome.tabs.get(id)).active, other.id));
await h.grantOpen(index);
ok('the icon returns from the standalone chat to its visible side panel', await h.waitFor(() => visible(other.id)));
await h.close();
process.exit(0);
