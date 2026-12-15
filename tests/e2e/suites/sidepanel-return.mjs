import { launchSidePanel } from '../sidepanel.mjs';
import { ext } from '../harness.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, condition) => console.log(condition ? 'PASS' : 'FAIL', label);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const active = (id) => sw.evaluate(async (tabId) => (await chrome.tabs.get(tabId).catch(() => null))?.active, id);
const chatFor = async (source) => {
  const page = await context.newPage();
  const path = 'panel.html?source=' + source;
  await page.goto('chrome-extension://' + ext + '/' + path);
  await page.waitForFunction(() => Boolean(document.getElementById('more-chip')?.title));

  return { page, id: await page.evaluate(async () => (await chrome.tabs.getCurrent()).id) };
};
const requestReturn = async (chat) => {
  const index = await sw.evaluate(() => globalThis.openCalls.length);
  await h.toggle(chat.id);
  await h.waitFor(() => sw.evaluate((i) => Boolean(globalThis.openCalls[i]), index));

  return index;
};

await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const source = await h.tabIdOf('/options.html');
const other = await context.newPage();
await other.goto(`http://127.0.0.1:${port}/page?other`);
const otherId = await h.tabIdOf('?other');
const chat = await chatFor(source);
const held = await requestReturn(chat);
ok('the source is active before the native open', await active(source));
await other.bringToFront();
await h.grantOpen(held);
await pause(550);
ok('finishing a return respects a switch to another tab', await active(otherId));

const retry = await chatFor(otherId);
const rejected = await requestReturn(retry);
await sw.evaluate((index) => globalThis.openCalls[index].reject(new Error('Refused')), rejected);
await pause(500);
ok('a refused sidebar return keeps the chat accessible', !retry.page.isClosed() && await active(retry.id));
ok('a failed return never silently switches to Floating', !(await other.evaluate(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'))));

const restricted = await context.newPage();
await restricted.goto('chrome-extension://' + ext + '/options.html#restricted');
const restrictedId = await h.tabIdOf('#restricted');
const keyboard = await chatFor(restrictedId);
await keyboard.page.evaluate(() => {
  chrome.sidePanel.open = async () => { throw new Error('Refused'); };
});
await keyboard.page.keyboard.press('Alt+m');
await pause(500);
ok('a refused shortcut return to a restricted page preserves the chat tab', !keyboard.page.isClosed() && await active(keyboard.id));
await sw.evaluate(() => {
  const execute = chrome.scripting.executeScript.bind(chrome.scripting);
  chrome.scripting.executeScript = async (options) => {
    if (options.args?.[0] === 'open') {
      globalThis.activeOnInjection = (await chrome.tabs.get(options.target.tabId)).active;
    }

    return execute(options);
  };
});
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
const floating = await chatFor(otherId);
await h.toggle(floating.id);
ok('Floating activates the source before waiting for its animation frame', await h.waitFor(() => sw.evaluate(() => globalThis.activeOnInjection !== undefined)) && await sw.evaluate(() => globalThis.activeOnInjection));
ok('a successful Floating return closes its chat', await h.waitFor(() => floating.page.isClosed()) && await active(otherId));
await h.close();
process.exit(0);
