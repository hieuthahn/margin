import { launchSidePanel } from '../sidepanel.mjs';
import { ext } from '../harness.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, condition) => console.log(condition ? 'PASS' : 'FAIL', label);
const active = (id) => sw.evaluate(async (tabId) => (await chrome.tabs.get(tabId).catch(() => null))?.active, id);
const idOf = (page) => page.evaluate(async () => (await chrome.tabs.getCurrent()).id);
const optionsTab = async (hash) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${ext}/options.html#${hash}`);

  return { page, id: await h.tabIdOf(`#${hash}`) };
};
const readyChat = async (page) => {
  await page.waitForFunction(() => Boolean(document.getElementById('more-chip')?.title));

  return { page, id: await idOf(page) };
};
const chatFor = async (source) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${ext}/panel.html?source=${source}`);

  return readyChat(page);
};
const chatInWindow = async (source, windowId) => {
  const url = `chrome-extension://${ext}/panel.html?source=${source}`;
  const tab = await sw.evaluate(({ url: target, windowId: id }) => chrome.tabs.create({ url: target, windowId: id, active: true }), { url, windowId });
  const page = await h.waitFor(() => context.pages().find((candidate) => candidate.url() === url));

  return { ...(await readyChat(page)), id: tab.id };
};
const requestReturn = async (chat) => {
  const index = await sw.evaluate(() => globalThis.openCalls.length);
  await h.toggle(chat.id);
  await h.waitFor(() => sw.evaluate((i) => Boolean(globalThis.openCalls[i]), index));

  return index;
};
const openCount = () => sw.evaluate(() => globalThis.openCalls.length);

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));

const background = await optionsTab('delayed-background');
const backgroundChat = await chatFor(background.id);
const backgroundHeld = await requestReturn(backgroundChat);
await backgroundChat.page.goto(`chrome-extension://${ext}/options.html#chat-navigated`);
await h.grantOpen(backgroundHeld);
ok('a delayed success keeps a chat tab navigated to options.html (background)', !await h.waitFor(() => backgroundChat.page.isClosed(), 1500) && await active(background.id));

const front = await optionsTab('delayed-front');
const frontChat = await chatFor(front.id);
const frontHeld = await requestReturn(frontChat);
await frontChat.page.bringToFront();
await frontChat.page.goto(`chrome-extension://${ext}/options.html#chat-navigated-front`);
await front.page.bringToFront();
await h.grantOpen(frontHeld);
ok('a delayed success preserves the navigated tab after manual reselection', !await h.waitFor(() => frontChat.page.isClosed(), 1500));
ok('the manually reselected source stays active after a delayed success', Boolean(await h.waitFor(() => active(front.id), 1500)));

const sourceA = await optionsTab('window-source');
const windowB = await sw.evaluate((url) => chrome.windows.create({ url, focused: true }), `http://127.0.0.1:${port}/page?window-b-first`);
const secondChat = await chatInWindow(sourceA.id, windowB.id);
const bystander = await sw.evaluate(({ url, windowId }) => chrome.tabs.create({ url, windowId, active: false }), { url: `http://127.0.0.1:${port}/page?window-b-other`, windowId: windowB.id });
const refused = await requestReturn(secondChat);
await sw.evaluate((id) => chrome.tabs.update(id, { active: true }), bystander.id);
await sw.evaluate((index) => globalThis.openCalls[index].reject(new Error('Refused')), refused);
await h.waitFor(() => active(secondChat.id), 1500);
ok('a refused return in a second window keeps the tab the user picked there', await active(bystander.id) && !await active(secondChat.id) && !secondChat.page.isClosed());

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
const restricted = await optionsTab('floating-return');
const floating = await chatFor(restricted.id);
const before = await openCount();
await h.toggle(floating.id);
const requested = await h.waitFor(async () => (await openCount()) > before, 2000);
ok('a Floating return on an options.html source requests the native open', Boolean(requested));
if (requested) {
  await h.grantOpen(before);
}
ok('a successful Floating return from an options.html source closes its chat', Boolean(await h.waitFor(() => floating.page.isClosed(), 2000)) && await active(restricted.id));
await h.close();
process.exit(0);
