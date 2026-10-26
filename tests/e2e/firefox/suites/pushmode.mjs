import { EXT_ID, UUID, ok, setup, sleep } from '../harness.mjs';
import { contextOf } from '../bidi.mjs';

const h = await setup({ storage: { sidebarMode: 'push' } });
try {
  const fixedUrl = `${h.mockBase}/fixed`;
  const fixed = contextOf(h.send, await h.openTab(fixedUrl));
  const fixedTab = await h.tabOf(fixedUrl);
  const geometry = () => fixed.evaluate(() => {
    const style = getComputedStyle(document.documentElement);

    return { margin: [style.marginLeft, style.marginRight], headerRight: document.getElementById('hd').getBoundingClientRect().right, width: innerWidth, host: Boolean(document.querySelector('margin-sidebar')) };
  });
  const before = await geometry();
  await sleep(1000);

  const shortcut = await h.pressShortcut();
  const opened = await h.waitSidebar(true, `panel.html?tab=${fixedTab.id}`);
  ok('the shortcut opens the sidebar on the tab\'s own panel', opened.open && opened.url.endsWith(`panel.html?tab=${fixedTab.id}`), `${shortcut} ${JSON.stringify(opened)}`);
  await sleep(600);
  const narrowed = await geometry();
  ok('the page really narrows and keeps a zero html margin', narrowed.width < before.width && narrowed.margin.join() === '0px,0px' && !narrowed.host, JSON.stringify([before.width, narrowed]));
  ok('a position:fixed header keeps its right edge at innerWidth', narrowed.headerRight === narrowed.width, JSON.stringify(narrowed));
  await h.pressShortcut();
  ok('pressing the shortcut again closes the sidebar', !(await h.waitSidebar(false)).open);
  ok('the page widens back', (await geometry()).width === before.width);

  await h.clickToolbarButton();
  const viaToolbar = await h.waitSidebar(true, `panel.html?tab=${fixedTab.id}`);
  ok('the toolbar button opens the sidebar on the tab\'s own panel', viaToolbar.open && viaToolbar.url.endsWith(`panel.html?tab=${fixedTab.id}`), JSON.stringify(viaToolbar));
  await sleep(1500);
  await h.clickToolbarButton();
  ok('the toolbar button closes it again', !(await h.waitSidebar(false)).open);

  const stopBackground = () => h.browserUi.evaluate((id) => {
    const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');

    return ExtensionParent.GlobalManager.getExtension(id).terminateBackground();
  }, EXT_ID);
  await stopBackground();
  await sleep(1000);
  await h.pressShortcut();
  const cold = await h.waitSidebar(true, `panel.html?tab=${fixedTab.id}`);
  ok('the shortcut opens the sidebar from a cold background', cold.open && cold.url.endsWith(`panel.html?tab=${fixedTab.id}`), JSON.stringify(cold));
  await sleep(2500);
  await stopBackground();
  await sleep(1000);
  await h.pressShortcut();
  ok('and closes it again from a cold background', !(await h.waitSidebar(false)).open);

  await h.bootFrame.evaluate(() => browser.storage.local.set({ sidebarMode: 'overlay' }));
  await sleep(500);
  await h.send('browsingContext.activate', { context: h.page.context });
  const panel = await h.openOverlay();
  await panel.click('#prompt');
  await panel.type('Tóm tắt');
  await panel.press('Enter');
  await panel.waitFor(() => !document.body.classList.contains('busy') && document.querySelector('.message.assistant'), [], 20000);
  const messages = () => document.querySelectorAll('.message').length;
  const floatingCount = await panel.evaluate(messages);
  await panel.click('#mode-switch .dd-trigger');
  await sleep(300);
  const hint = await panel.evaluate(() => document.querySelector('#mode-switch .dd-opt[data-index="0"] .dd-opt-hint')?.textContent ?? '');
  ok('the Sidebar option names the shortcut that opens it', /M/.test(hint), hint);
  await panel.click('#mode-switch .dd-opt[data-index="0"]');
  await sleep(1500);
  ok('choosing Sidebar in the overlay stores the mode and puts the overlay away', !(await h.overlayState()).open && (await h.bootFrame.evaluate(() => browser.storage.local.get('sidebarMode'))).sidebarMode === 'push');
  await h.pressShortcut();
  const switched = await h.waitSidebar(true, `panel.html?tab=${h.pageTab.id}`);
  ok('the next shortcut press opens the sidebar on this tab\'s panel', switched.open && switched.url.endsWith(`panel.html?tab=${h.pageTab.id}`), JSON.stringify(switched));
  await sleep(1500);
  ok('the sidebar carries the same conversation', (await h.inSidebar(messages)) === floatingCount, `${floatingCount}`);

  await h.clickInSidebar('#mode-switch .dd-trigger');
  await sleep(300);
  await h.clickInSidebar('#mode-switch .dd-opt[data-index="1"]');
  ok('Sidebar to Floating closes the sidebar from a click inside it', !(await h.waitSidebar(false)).open);
  await sleep(1200);
  const back = await h.panelFrame().catch(() => null);
  ok('and shows the overlay with the same conversation', (await h.overlayState()).open && back !== null && (await back.evaluate(messages)) === floatingCount);

  await h.bootFrame.evaluate(() => browser.storage.local.set({ sidebarMode: 'push' }));
  await sleep(500);
  await h.send('browsingContext.activate', { context: fixed.context });
  await h.pressShortcut();
  await h.waitSidebar(true, `panel.html?tab=${fixedTab.id}`);
  await sleep(1500);
  ok('another tab starts with its own empty conversation', (await h.inSidebar(messages)) === 0);
  await h.send('browsingContext.activate', { context: h.page.context });
  const returned = await h.waitSidebar(true, `panel.html?tab=${h.pageTab.id}`);
  await sleep(1500);
  ok('going back to the first tab brings its conversation back', returned.url.endsWith(`panel.html?tab=${h.pageTab.id}`) && (await h.inSidebar(messages)) === floatingCount, JSON.stringify(returned));

  await h.send('browsingContext.activate', { context: h.page.context });
  await h.waitSidebar(true, `panel.html?tab=${h.pageTab.id}`);
  await sleep(1500);
  const panelTabUrl = `moz-extension://${UUID}/panel.html?source=${h.pageTab.id}`;
  const panelTabContext = async () => (await h.send('browsingContext.getTree', {})).contexts.find((node) => node.url === panelTabUrl)?.context ?? null;
  await h.clickInSidebar('#mode-switch .dd-trigger');
  await sleep(300);
  await h.clickInSidebar('#mode-switch .dd-opt[data-index="2"]');
  let tabContext = null;
  for (let tries = 0; tries < 40 && !tabContext; tries += 1) {
    await sleep(250);
    tabContext = await panelTabContext();
  }
  ok('Open in New Tab from the sidebar opens panel.html?source=<id>', Boolean(tabContext), panelTabUrl);
  ok('Open in New Tab closes the sidebar', !(await h.waitSidebar(false)).open);
  const tabPanel = contextOf(h.send, tabContext);
  await tabPanel.waitFor(() => document.querySelectorAll('.message').length > 0, [], 15000);
  ok('the tab panel continues the same conversation', (await tabPanel.evaluate(messages)) === floatingCount, `${floatingCount}`);
  await sleep(500);
  await h.pressAltM();
  const reopened = await h.waitSidebar(true, `panel.html?tab=${h.pageTab.id}`);
  ok('Alt+M in the tab panel reopens the sidebar on the source tab', reopened.open && reopened.url.endsWith(`panel.html?tab=${h.pageTab.id}`), JSON.stringify(reopened));
  for (let tries = 0; tries < 20 && await panelTabContext(); tries += 1) {
    await sleep(250);
  }
  ok('Alt+M in the tab panel closes the tab panel', !(await panelTabContext()));
  await sleep(1500);
  ok('the reopened sidebar carries the same conversation', (await h.inSidebar(messages)) === floatingCount);
  ok('Alt+M returned with no overlay on the source page', !(await h.overlayState()).open);
} finally {
  await h.close();
}
