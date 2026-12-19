import { ext } from '../harness.mjs';
import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const origin = `http://127.0.0.1:${port}`;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const visible = async (tabId) => {
  const panel = await h.sidePanelFor(tabId);

  return Boolean(panel) && await h.evalIn(await h.attach(panel.targetId), `document.visibilityState === 'visible'`).catch(() => false);
};
const shownAfterSwitch = async (page, tabId) => {
  await page.bringToFront();
  await pause(1500);

  return visible(tabId);
};
const toolbarOpen = async (page, tabId) => {
  await page.bringToFront();
  await pause(500);
  await h.toggle(tabId);
  await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length) - 1).catch(() => {});
  const shown = await h.waitFor(() => visible(tabId));
  await pause(1500);

  return shown;
};
const toolbarClose = async (tabId) => {
  await h.toggle(tabId);

  return h.waitFor(async () => !(await h.sidePanelFor(tabId)), 4000);
};
const messages = async (tabId) => {
  const session = await h.attach((await h.sidePanelFor(tabId)).targetId);

  return h.evalIn(session, 'JSON.stringify([...document.querySelectorAll(".message")].map((e) => e.textContent))').then((json) => JSON.parse(json ?? '[]').join('|'));
};
const tabPage = async (path) => {
  const page = await context.newPage();
  await page.goto(`${origin}${path}`);

  return { page, id: await h.tabIdOf(path) };
};

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const a = await tabPage('/page?perTabA');
const b = await tabPage('/page?perTabB');
const c = await tabPage('/page?perTabC');
const now = Date.now();
await sw.evaluate(({ id, url, now }) => Promise.all([
  chrome.storage.local.set({ conversations: [{ id: 'conv-a', title: 'Chat của tab A', url, preset: 'Chat', sessions: {}, createdAt: now, updatedAt: now, messages: [{ role: 'user', text: 'hỏi ở tab A' }, { role: 'assistant', text: 'trả lời ở tab A' }] }] }),
  chrome.storage.session.set({ [`overlayConversation:${id}`]: 'conv-a' }),
]), { id: a.id, url: `${origin}/page?perTabA`, now });

ok('the toolbar opens the side panel on tab A', await toolbarOpen(a.page, a.id));
ok('tab A shows its own conversation', await h.waitFor(async () => (await messages(a.id)).includes('trả lời ở tab A')));
ok('switching to tab B shows no side panel there', !(await shownAfterSwitch(b.page, b.id)) && !(await h.sidePanelFor(b.id)));
ok('tab B, never opened, stays disabled while tab A has a panel', (await h.panelState(b.id)).enabled === false, JSON.stringify(await h.panelState(b.id)));
ok('tab A shows its side panel again when it comes back', await shownAfterSwitch(a.page, a.id));
ok('tab C shows no side panel either', !(await shownAfterSwitch(c.page, c.id)));

ok('the toolbar opens the side panel on tab B', await toolbarOpen(b.page, b.id));
ok('tab B does not show the conversation of tab A', !(await messages(b.id)).includes('tab A'), await messages(b.id));
ok('tab A kept its side panel and its conversation', await shownAfterSwitch(a.page, a.id) && (await messages(a.id)).includes('trả lời ở tab A'));

await b.page.bringToFront();
await pause(500);
ok('the toolbar closes the side panel on tab B', await toolbarClose(b.id));
await pause(500);
ok('tab B is disabled after its close, so returning to it cannot bring the panel back', await h.waitFor(async () => (await h.panelState(b.id)).enabled === false, 3000));
ok('closing tab B leaves the side panel of tab A open', await shownAfterSwitch(a.page, a.id));
ok('returning to tab B shows no side panel', !(await shownAfterSwitch(b.page, b.id)));

ok('tab B opens again', await toolbarOpen(b.page, b.id));
await h.browser.send('Target.closeTarget', { targetId: (await h.sidePanelFor(b.id)).targetId });
await h.waitFor(async () => !(await h.sidePanelFor(b.id)), 3000);
ok('a side panel the browser closed leaves tab A open', await shownAfterSwitch(a.page, a.id));

ok('tab C opens beside tab A', await toolbarOpen(c.page, c.id));
await c.page.close();
ok('closing a tab leaves the side panel of another tab open', await shownAfterSwitch(a.page, a.id));

const menu = await h.attach((await h.sidePanelFor(a.id)).targetId);
await h.clickIn(menu, '#mode-switch .dd-trigger');
await h.waitFor(() => h.evalIn(menu, 'Boolean(document.querySelector("#mode-switch .dd-pop:popover-open"))'));
await pause(300);
ok('tab B opens once more', await toolbarOpen(b.page, b.id));
await a.page.bringToFront();
await pause(800);
const index = await h.evalIn(menu, `[...document.querySelectorAll("#mode-switch .dd-opt")].findIndex((e) => e.textContent.includes('Mở trong tab mới'))`);
await h.clickIn(menu, `#mode-switch .dd-opt:nth-child(${index + 1})`);
await pause(1500);
const chatTab = context.pages().find((page) => page.url().includes(`panel.html?source=${a.id}`));
ok('Open in New Tab moves tab A chat into a tab of its own', Boolean(chatTab));
ok('Open in New Tab on tab A leaves the side panel of tab B open', await shownAfterSwitch(b.page, b.id));
await chatTab?.close();

const overlayOpen = (page) => page.evaluate(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open') ?? false);
const d = await tabPage('/page?perTabD');
const e = await tabPage('/page?perTabE');
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
await pause(800);
ok('switching to Floating shows no side panel on a tab never opened', !(await shownAfterSwitch(d.page, d.id)));
ok('switching to Floating keeps the side panel tab B already had', await shownAfterSwitch(b.page, b.id));
await d.page.bringToFront();
await h.toggle(d.id);
ok('Floating mode opens the overlay on tab D', await h.waitFor(() => overlayOpen(d.page), 4000));
await e.page.bringToFront();
await pause(800);
ok('tab E shows no overlay', !(await overlayOpen(e.page)));
await e.page.reload();
await pause(1500);
ok('tab E still shows no overlay after a reload', !(await overlayOpen(e.page)));
await h.toggle(e.id);
ok('Floating mode opens the overlay on tab E', await h.waitFor(() => overlayOpen(e.page), 4000));
await pause(800);
await h.toggle(e.id);
ok('the toolbar closes the overlay on tab E', await h.waitFor(async () => !(await overlayOpen(e.page)), 4000));
await d.page.bringToFront();
await pause(800);
ok('closing tab E leaves the overlay of tab D open', await overlayOpen(d.page));
await d.page.reload();
await pause(2000);
ok('tab D keeps its overlay after a reload', await h.waitFor(() => overlayOpen(d.page), 4000));
await d.page.close();
await e.page.close();
const plain = await context.newPage();
await plain.goto(`chrome-extension://${ext}/options.html#perTabPlain`);
const plainId = await h.tabIdOf('options.html#perTabPlain');
const other = await context.newPage();
await other.goto(`chrome-extension://${ext}/options.html#perTabOther`);
const otherId = await h.tabIdOf('options.html#perTabOther');
ok('Floating mode opens a side panel on a page that cannot host the overlay', await toolbarOpen(plain, plainId));
ok('another such page does not show that side panel', !(await shownAfterSwitch(other, otherId)) && !(await h.sidePanelFor(otherId)));
ok('the first page keeps its side panel', await shownAfterSwitch(plain, plainId));
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
await pause(800);
await plain.close();
await other.close();

await b.page.bringToFront();
await pause(500);
ok('the toolbar closes tab B', await toolbarClose(b.id));
ok('the worker stops', await h.stopWorker());
await pause(500);
const fresh = await tabPage('/page?perTabFresh');
await fresh.page.bringToFront();
ok('with no panel left in the window, the active tab is enabled ahead of a cold click', await h.waitFor(async () => (await h.panelState(fresh.id)).enabled, 4000));
await h.nativeOpen(fresh.id);
ok('a cold click opens the side panel on that tab', await h.waitFor(() => visible(fresh.id)));
await pause(1500);
ok('the other tabs stay closed', !(await shownAfterSwitch(a.page, a.id)) && !(await shownAfterSwitch(b.page, b.id)));

await h.close();
process.exit(0);
