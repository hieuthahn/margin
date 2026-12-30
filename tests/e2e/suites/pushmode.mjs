import { ext, overlaySource } from '../harness.mjs';
import { launchSidePanel } from '../sidepanel.mjs';
const h = await launchSidePanel();
const { context, sw, port } = h;
const origin = `http://127.0.0.1:${port}`;
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const setStored = (values) => sw.evaluate((v) => chrome.storage.local.set(v), values);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const run = (id, action) => sw.evaluate(`(async () => { ${overlaySource}; const [r] = await chrome.scripting.executeScript({ target: { tabId: ${id} }, func: controlOverlay, args: [${JSON.stringify(action)}, ${id}, await mintPanelToken(${id})] }); return r.result; })()`);
const openCount = () => sw.evaluate(() => globalThis.openCalls.length);
const overlayOpen = (page) => page.evaluate(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open') ?? false);
const margins = (page) => page.evaluate(() => { const s = getComputedStyle(document.documentElement); return { left: Math.round(parseFloat(s.marginLeft)), right: Math.round(parseFloat(s.marginRight)) }; });
const texts = (session) => h.evalIn(session, 'JSON.stringify([...document.querySelectorAll(".message")].map((e) => e.textContent))').then((json) => JSON.parse(json ?? '[]').join('|'));
const open = async (id) => {
  await h.toggle(id);
  await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length) - 1);
  const target = await h.waitFor(() => h.sidePanelFor(id));
  if (target) {
    await pause(1500);
    await h.panelReady(await h.attach(target.targetId));
  }

  return target;
};
const openNative = async (id) => {
  const ready = await h.waitFor(async () => { const state = await h.panelState(id); return state.enabled && state.path === `panel.html?tab=${id}` && !state.openOnClick && state; });
  if (!ready) {
    return undefined;
  }
  await h.toggle(id);
  await h.grantOpen(await sw.evaluate(() => globalThis.openCalls.length) - 1);
  const target = await h.waitFor(() => h.sidePanelFor(id));
  if (target) {
    await pause(1500);
    await h.panelReady(await h.attach(target.targetId));
  }

  return target;
};
const closeFrom = async (session, id) => {
  await h.closeByShortcut(session);

  return gone(id);
};
const gone = (id) => h.waitFor(async () => !(await h.sidePanelFor(id)), 4000);
const choose = async (session, label) => {
  await h.clickIn(session, '#mode-switch .dd-trigger');
  await h.waitFor(() => h.evalIn(session, 'Boolean(document.querySelector("#mode-switch .dd-pop:popover-open"))'));
  await pause(300);
  const index = await h.evalIn(session, `[...document.querySelectorAll("#mode-switch .dd-opt")].findIndex((e) => e.textContent.includes(${JSON.stringify(label)}))`);
  await h.clickIn(session, `#mode-switch .dd-opt:nth-child(${index + 1})`);
  await pause(600);
};

const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html`);
await options.waitForSelector('#mode-slot .dd-trigger');
ok('mode picker defaults to floating', (await options.textContent('#mode-slot .dd-text')) === 'Nổi');
await options.click('#mode-slot .dd-trigger');
await options.click('#mode-slot .dd-opt:has-text("Thanh bên")');
await options.click('.save');
await options.waitForFunction(() => document.querySelector('.save').disabled);
ok('push is saved', (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode === 'push');
await options.click('#reset');
ok('reset puts the picker back on floating', (await options.textContent('#mode-slot .dd-text')) === 'Nổi');
await options.close();

const page = await context.newPage();
await page.goto(`${origin}/fixed`);
const idA = await h.tabIdOf('/fixed');
await page.bringToFront();

await setStored({ sidebarMode: 'overlay' });
await pause(200);
await h.toggle(idA);
await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
ok('floating mode still opens the overlay', await overlayOpen(page));
ok('floating mode shows no side panel beside the overlay', !(await h.sidePanelFor(idA)));
ok('floating mode leaves the toolbar click to the worker', (await h.panelState(idA)).openOnClick === false && (await h.panelState(idA)).enabled === false, JSON.stringify(await h.panelState(idA)));

await setStored({ sidebarMode: 'push' });
await page.waitForFunction(() => !document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
ok('Sidebar mode set elsewhere closes the open overlay', !(await overlayOpen(page)));
await h.toggle(idA);
await pause(600);
ok('a toolbar click that reaches the worker in Sidebar mode never shows the overlay', !(await overlayOpen(page)) && !(await h.sidePanelFor(idA)));
const opensBeforeClick = await openCount();
const emptyPanel = await openNative(idA);
ok('Sidebar mode readies the tab panel before any gesture and the browser opens it', Boolean(emptyPanel) && new URL(emptyPanel.url).search === `?tab=${idA}`, JSON.stringify(emptyPanel?.url));
ok('one toolbar click in Sidebar mode asks for exactly one side panel open', await openCount() - opensBeforeClick === 1);
ok('the overlay stays closed', !(await overlayOpen(page)));
ok('the page keeps a zero html margin and no push style', JSON.stringify(await margins(page)) === '{"left":0,"right":0}' && !(await page.evaluate(() => Boolean(document.getElementById('margin-push-style')))), JSON.stringify(await margins(page)));
ok('the fixed header ends at the viewport edge', await page.evaluate(() => Math.round(document.getElementById('hd').getBoundingClientRect().right) === innerWidth));
const emptySession = await h.attach(emptyPanel.targetId);
ok('a new tab starts with an empty conversation', (await h.evalIn(emptySession, 'document.querySelectorAll(".message").length')) === 0 && await h.evalIn(emptySession, 'Boolean(document.getElementById("mode-switch"))'));
ok('the switcher shows Sidebar as the mode', (await h.evalIn(emptySession, 'document.querySelector("#mode-switch .dd-text")?.textContent')) === 'Thanh bên');

const opensBeforeClose = await openCount();
ok('Alt+M inside the side panel closes it', await closeFrom(emptySession, idA));
ok('a closed side panel asks for no new open', await openCount() === opensBeforeClose);

const now = Date.now();
await sw.evaluate(({ id, url, now }) => Promise.all([
  chrome.storage.local.set({ conversations: [{ id: 'conv-seed', title: 'Cuộc trò chuyện cũ', url, preset: 'Chat', sessions: {}, createdAt: now, updatedAt: now, messages: [{ role: 'user', text: 'câu hỏi cũ' }, { role: 'assistant', text: 'trả lời cũ' }] }] }),
  chrome.storage.session.set({ [`overlayConversation:${id}`]: 'conv-seed' }),
]), { id: idA, url: `${origin}/fixed`, now });
const reopened = await openNative(idA);
const reopenedSession = await h.attach(reopened.targetId);
await h.waitFor(async () => (await texts(reopenedSession)).includes('trả lời cũ'));
ok('the side panel resumes the conversation stored for the tab', (await texts(reopenedSession)).includes('trả lời cũ'), await texts(reopenedSession));

const pageB = await context.newPage();
await pageB.goto(`${origin}/page?b`);
await pageB.bringToFront();
const idB = await h.tabIdOf('/page?b');
const panelB = await open(idB);
const sessionB = await h.attach(panelB.targetId);
ok('a second tab gets its own side panel', Boolean(panelB) && new URL(panelB.url).search === `?tab=${idB}` && panelB.targetId !== reopened.targetId, JSON.stringify((await h.sidePanels()).map((panel) => panel.url)));
ok('no side panel exists without a tab', (await h.sidePanels()).every((panel) => new URL(panel.url).searchParams.has('tab')));
ok('the second panel does not show the first tab conversation', !(await texts(sessionB)).includes('trả lời cũ'), await texts(sessionB));
ok('the first panel still shows its own conversation', (await texts(reopenedSession)).includes('trả lời cũ'));
ok('closing the second panel closes it', await closeFrom(sessionB, idB));
await pageB.close();
await page.bringToFront();
await pause(1500);
const shownA = await h.sidePanelFor(idA) ? await h.evalIn(reopenedSession, 'document.visibilityState').catch(() => 'gone') : 'gone';
ok('closing the second panel leaves the first one open', shownA === 'visible', shownA);
await h.waitFor(async () => (await texts(reopenedSession)).includes('trả lời cũ'));

await choose(reopenedSession, 'Nổi');
await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
const floatFrame = page.frames().find((frame) => frame.url().includes('/panel.html'));
await floatFrame.waitForFunction(() => document.querySelector('.message.assistant')?.textContent.includes('trả lời cũ'));
ok('Sidebar to Floating writes the mode and opens the overlay', (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode === 'overlay' && await overlayOpen(page));
ok('Sidebar to Floating closes the side panel', await gone(idA));
ok('Sidebar to Floating disables the tab panel', (await h.panelState(idA)).enabled === false && (await h.panelState(idA)).openOnClick === false, JSON.stringify(await h.panelState(idA)));
const other = await context.newPage();
await other.goto(`${origin}/page?other`);
await other.bringToFront();
await pause(300);
await page.bringToFront();
await pause(600);
ok('reselecting the tab does not bring the side panel back', !(await h.sidePanelFor(idA)) && (await h.panelState(idA)).enabled === false);
await other.close();
ok('the overlay shows the same conversation', (await floatFrame.$$eval('.message', (all) => all.map((e) => e.textContent))).join('|').includes('trả lời cũ'));
ok('the overlay is inset again, with no page margin', await page.evaluate(() => Math.round(document.querySelector('margin-sidebar').getBoundingClientRect().right) === innerWidth - 12) && JSON.stringify(await margins(page)) === '{"left":0,"right":0}');

await floatFrame.click('#close-panel');
await page.waitForTimeout(500);
ok('the overlay opened from the side panel closes from its own close button', !(await overlayOpen(page)));
await run(idA, 'open');
await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
await floatFrame.click('#mode-switch .dd-trigger');
await floatFrame.waitForSelector('#mode-switch .dd-pop:popover-open');
await page.waitForTimeout(300);
const opensBeforeSwitch = await openCount();
await floatFrame.click('#mode-switch .dd-opt:has-text("Thanh bên")');
const swapped = await h.waitFor(() => h.sidePanelFor(idA));
ok('the real switcher click opened the panel with no stubbed sidePanel.open', await openCount() === opensBeforeSwitch);
ok('Floating to Sidebar opens the side panel for the tab', Boolean(swapped) && new URL(swapped.url).search === `?tab=${idA}`, JSON.stringify(swapped?.url));
await page.waitForFunction(() => !document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
ok('Floating to Sidebar closes the overlay and writes the mode', !(await overlayOpen(page)) && (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode === 'push');
await pause(1500);
const swappedSession = await h.attach(swapped.targetId);
await h.waitFor(async () => (await texts(swappedSession)).includes('trả lời cũ'));
ok('Floating to Sidebar keeps the conversation', (await texts(swappedSession)).includes('trả lời cũ'), await texts(swappedSession));
ok('the page stays unmargined after the swap', JSON.stringify(await margins(page)) === '{"left":0,"right":0}');

ok('Alt+M inside the side panel closes it again after a swap', await closeFrom(swappedSession, idA));

const pageOther = await context.newPage();
await pageOther.goto(`${origin}/page?o`);
await page.bringToFront();
const reopenForTab = await openNative(idA);
const tabSession = await h.attach(reopenForTab.targetId);
const [newTab] = await Promise.all([context.waitForEvent('page'), choose(tabSession, 'Mở trong tab mới')]);
await newTab.waitForLoadState();
ok('Open in New Tab works from the side panel', newTab.url() === `chrome-extension://${ext}/panel.html?source=${idA}`, newTab.url());
ok('Open in New Tab closes the side panel', await gone(idA));
await newTab.waitForSelector('.message.assistant');
ok('the tab panel continues the same conversation', (await newTab.$$eval('.message', (all) => all.map((e) => e.textContent))).join('|').includes('trả lời cũ'));
await pageOther.bringToFront();
await page.bringToFront();
await newTab.bringToFront();
await pause(500);
ok('reselecting the source tab does not bring the closed side panel back', !(await h.sidePanelFor(idA)), JSON.stringify([(await h.sidePanels()).map((p) => p.url), await h.panelState(idA)]));
const opensBeforeReturn = await openCount();
await newTab.keyboard.press('Alt+KeyM');
const returnedPanel = await h.waitFor(() => h.sidePanelFor(idA));
ok('Alt+M in the tab panel reopens the native side panel on the source tab', Boolean(returnedPanel) && new URL(returnedPanel.url).search === `?tab=${idA}`, JSON.stringify(returnedPanel?.url));
await newTab.waitForEvent('close', { timeout: 5000 }).catch(() => {});
ok('Alt+M in the tab panel closes the tab panel and activates the source tab', !(await h.tabIdOf(`panel.html?source=${idA}`)) && await sw.evaluate((id) => chrome.tabs.get(id).then((tab) => tab.active), idA));
ok('Alt+M in Sidebar mode opens no overlay and no stubbed sidePanel.open', !(await overlayOpen(page)) && await openCount() === opensBeforeReturn);
await pause(1500);
const returnedSession = await h.attach(returnedPanel.targetId);
await h.waitFor(async () => (await texts(returnedSession)).includes('trả lời cũ'));
ok('the reopened side panel keeps the same conversation', (await texts(returnedSession)).includes('trả lời cũ'), await texts(returnedSession));
ok('Alt+M inside the reopened side panel closes it', await closeFrom(returnedSession, idA));

const pageC = await context.newPage();
await pageC.goto(`${origin}/page?c`);
await pageC.bringToFront();
const idC = await h.tabIdOf('/page?c');
const panelC = await openNative(idC);
const sessionC = await h.attach(panelC.targetId);
const [tabC] = await Promise.all([context.waitForEvent('page'), choose(sessionC, 'Mở trong tab mới')]);
await tabC.waitForLoadState();
ok('Open in New Tab from a page that never had the overlay plants no overlay host', await pageC.evaluate(() => document.querySelector('margin-sidebar') === null));
await tabC.close();
await pageC.close();
await page.bringToFront();

await setStored({ sidebarMode: 'overlay' });
await pause(300);
const plain = await context.newPage();
await plain.goto(`chrome-extension://${ext}/options.html#other`);
await plain.bringToFront();
const idPlain = await h.tabIdOf('options.html#other');
const plainPanel = await open(idPlain);
ok('a page that cannot host the overlay opens the side panel in floating mode', Boolean(plainPanel) && new URL(plainPanel.url).search === `?tab=${idPlain}`, JSON.stringify(plainPanel?.url));
const plainSession = await h.attach(plainPanel.targetId);
await choose(plainSession, 'Thanh bên');
ok('Sidebar on a page that cannot host the overlay keeps the side panel', (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode === 'push' && Boolean(await h.sidePanelFor(idPlain)));
await choose(plainSession, 'Nổi');
ok('Floating on a page that cannot host the overlay keeps the side panel', (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode === 'overlay' && Boolean(await h.sidePanelFor(idPlain)));
await h.toggle(idPlain);
ok('toggle closes the side panel of a page that cannot host the overlay', await gone(idPlain));
await setStored({ sidebarMode: 'push' });
await pause(300);
const plainAgain = await openNative(idPlain);
ok('Sidebar mode opens it again on such a page', Boolean(plainAgain));
await closeFrom(await h.attach(plainAgain.targetId), idPlain);

await page.bringToFront();
await h.waitFor(async () => (await h.panelState(idA)).enabled, 3000);
ok('the service worker is stopped', await h.stopWorker());
const asleep = await h.panelState(idA);
ok('with the worker asleep the tab keeps its panel options and leaves the click to the worker', asleep.enabled && asleep.path === `panel.html?tab=${idA}` && !asleep.openOnClick, JSON.stringify(asleep));
const woke = context.waitForEvent('serviceworker', { timeout: 10000 }).catch(() => null);
await h.helper.evaluate(() => chrome.runtime.sendMessage({ type: 'wake' }).catch(() => {}));
const fresh = (await woke) ?? context.serviceWorkers().at(-1);
const coldCall = await fresh.evaluate(async (tab) => {
  const calls = [];
  chrome.sidePanel.open = (options) => {
    calls.push(options);

    return Promise.resolve();
  };
  chrome.action.onClicked.dispatch(await chrome.tabs.get(tab));

  return calls.length === 1 && calls[0].tabId === tab;
}, idA);
ok('a click that wakes the worker calls sidePanel.open before any await', coldCall);
await h.nativeOpen(idA);
const cold = await h.waitFor(() => h.sidePanelFor(idA));
await pause(1500);
ok('the woken worker opens the tab panel', Boolean(cold) && new URL(cold.url).search === `?tab=${idA}`, JSON.stringify(cold?.url));
await pause(1000);
ok('waking the worker adds no overlay beside the panel', !(await overlayOpen(page)));
await h.close();
process.exit(0);
