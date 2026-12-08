import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const openOn = async (page, needle) => {
  await page.bringToFront();
  const id = await h.tabIdOf(needle);
  await h.waitFor(async () => (await h.panelState(id)).enabled);
  await h.nativeOpen(id);
  const panel = await h.waitFor(() => h.sidePanelFor(id));
  await h.waitFor(async () => h.evalIn(await h.attach(panel.targetId), `Boolean(document.getElementById('more-chip')?.title)`));

  return id;
};

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const first = await context.newPage();
await first.goto(`http://127.0.0.1:${port}/page?closeAllA`);
const second = await context.newPage();
await second.goto(`http://127.0.0.1:${port}/page?closeAllB`);
const firstId = await openOn(first, '/page?closeAllA');
const secondId = await openOn(second, '/page?closeAllB');
await new Promise((resolve) => setTimeout(resolve, 800));
const firstPanel = await h.attach((await h.sidePanelFor(firstId)).targetId);
await first.bringToFront();
ok('each tab shows its own side panel again when it comes to the front', await h.waitFor(() => h.evalIn(firstPanel, `document.visibilityState === 'visible'`)));
const third = await context.newPage();
await third.goto(`http://127.0.0.1:${port}/page?closeAllC`);
await openOn(third, '/page?closeAllC');
await third.close();
await first.bringToFront();
await new Promise((resolve) => setTimeout(resolve, 2500));
ok('closing a tab leaves the side panels of the other tabs open', await h.evalIn(firstPanel, `document.visibilityState === 'visible'`).catch(() => false));
await second.bringToFront();
await new Promise((resolve) => setTimeout(resolve, 500));

await h.toggle(secondId);
await h.waitFor(async () => !(await h.sidePanelFor(secondId)), 3000);
await first.bringToFront();
await new Promise((resolve) => setTimeout(resolve, 2500));
const shown = await h.sidePanelFor(firstId) ? await h.evalIn(firstPanel, 'document.visibilityState').catch(() => 'gone') : 'gone';
ok('closing the side panel on one tab closes it on every other tab', shown !== 'visible' && !(await h.sidePanelFor(secondId)), shown);
await h.toggle(firstId);
await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length - 1)).catch(() => {});
ok('the toolbar opens the side panel again on a tab closed that way', await h.waitFor(async () => await h.sidePanelFor(firstId) && await h.evalIn(await h.attach((await h.sidePanelFor(firstId)).targetId), `document.visibilityState === 'visible'`).catch(() => false)));

await second.bringToFront();
await h.toggle(secondId);
await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length - 1)).catch(() => {});
const secondPanel = await h.waitFor(() => h.sidePanelFor(secondId));
await new Promise((resolve) => setTimeout(resolve, 1500));
const firstAgain = await h.attach((await h.sidePanelFor(firstId)).targetId);
await h.browser.send('Target.closeTarget', { targetId: secondPanel.targetId });
await h.waitFor(async () => !(await h.sidePanelFor(secondId)), 3000);
await first.bringToFront();
await new Promise((resolve) => setTimeout(resolve, 2500));
const afterBrowserClose = await h.sidePanelFor(firstId) ? await h.evalIn(firstAgain, 'document.visibilityState').catch(() => 'gone') : 'gone';
ok('a side panel the browser closed closes the other tabs too', afterBrowserClose !== 'visible', afterBrowserClose);

const visible = async (tabId) => {
  const panel = await h.sidePanelFor(tabId);

  return Boolean(panel) && await h.evalIn(await h.attach(panel.targetId), `document.visibilityState === 'visible'`).catch(() => false);
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reopen = async (page, tabId) => {
  await page.bringToFront();
  await pause(1500);
  if (!await visible(tabId)) {
    await h.toggle(tabId);
    await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length - 1)).catch(() => {});
  }
  const shown = await h.waitFor(() => visible(tabId));
  await pause(1500);

  return shown;
};
ok('both side panels open again', await reopen(first, firstId) && await reopen(second, secondId));
await h.toggle(secondId);
ok('the toolbar closes the second side panel', await h.waitFor(async () => !(await visible(secondId)), 3000));
await pause(2500);
ok('the second side panel opens again', await reopen(second, secondId));
await first.bringToFront();
await pause(2500);
ok('the first tab kept its side panel closed', !(await visible(firstId)));
await second.bringToFront();
await pause(2000);
ok('visiting a tab whose panel the extension closed leaves the reopened side panel open', await visible(secondId));

ok('both side panels open once more', await reopen(first, firstId) && await reopen(second, secondId));
const menu = await h.attach((await h.sidePanelFor(secondId)).targetId);
await h.clickIn(menu, '#mode-switch .dd-trigger');
await h.waitFor(() => h.evalIn(menu, 'Boolean(document.querySelector("#mode-switch .dd-pop:popover-open"))'));
await pause(300);
const index = await h.evalIn(menu, `[...document.querySelectorAll("#mode-switch .dd-opt")].findIndex((e) => e.textContent.includes('Mở trong tab mới'))`);
await h.clickIn(menu, `#mode-switch .dd-opt:nth-child(${index + 1})`);
await pause(1500);
const page = context.pages().find((tab) => tab.url().includes('panel.html?source='));
await first.bringToFront();
await pause(2000);
ok('Open in New Tab on one tab leaves the side panel of another tab open', await visible(firstId));

await page.close();
ok('both side panels open a last time', await reopen(first, firstId) && await reopen(second, secondId));
await h.toggle(secondId);
ok('the toolbar closes the second side panel again', await h.waitFor(async () => !(await visible(secondId)), 3000));
await pause(1500);
ok('the worker stops', await h.stopWorker());
await h.nativeOpen(secondId);
ok('the second side panel opens after the worker restarts', await h.waitFor(() => visible(secondId)));
await pause(1500);
await first.bringToFront();
await pause(2500);
await second.bringToFront();
await pause(2000);
ok('a close reported after the worker restarts leaves the reopened side panel open', await visible(secondId) && !(await visible(firstId)));

const plain = await context.newPage();
await plain.goto(`chrome-extension://ddagmfenmpnjdoaaanejonjeafdoflka/options.html#closeAll`);
const plainId = await h.tabIdOf('options.html#closeAll');
const openNow = async (page, tabId) => {
  await page.bringToFront();
  await pause(1000);
  await h.nativeOpen(tabId);
  const shown = await h.waitFor(() => visible(tabId));
  await pause(1500);

  return shown;
};
ok('a side panel opens on a page that cannot host the overlay', await openNow(plain, plainId));
ok('the first side panel opens beside it', await openNow(first, firstId));
const switcher = await h.attach((await h.sidePanelFor(firstId)).targetId);
await h.clickIn(switcher, '#mode-switch .dd-trigger');
await h.waitFor(() => h.evalIn(switcher, 'Boolean(document.querySelector("#mode-switch .dd-pop:popover-open"))'));
await pause(300);
const floating = await h.evalIn(switcher, `[...document.querySelectorAll("#mode-switch .dd-opt")].findIndex((e) => e.textContent.includes('Nổi'))`);
await h.clickIn(switcher, `#mode-switch .dd-opt:nth-child(${floating + 1})`);
await pause(1500);
await plain.bringToFront();
await pause(2500);
ok('switching one tab to Floating leaves the side panel of a page that cannot host the overlay open', await visible(plainId));
await h.close();
process.exit(0);
