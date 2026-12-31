import { ext, ok, panelUrl } from '../harness.mjs';
import { startMock } from '../mock.mjs';
import { deliverPanelTokens } from '../panel-token-delivery.mjs';
import { chromium } from '../paths.mjs';
import { startRawChrome } from '../raw-chrome.mjs';

const server = await startMock();
const base = `http://127.0.0.1:${server.address().port}/page`;
const chrome = await startRawChrome();
const browser = await chromium.connectOverCDP(chrome.endpoint, { noDefaults: true });
const [context] = browser.contexts();
await context.addInitScript({ content: deliverPanelTokens });
const isWorker = (worker) => worker.url().includes(ext);
const sw = context.serviceWorkers().find(isWorker) ?? await context.waitForEvent('serviceworker', { predicate: isWorker });
await sw.evaluate((baseUrl) => chrome.storage.local.set({ providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl, defaultModel: 'm-a', models: ['m-a'] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' }, role: ['general'], shortcutNoticeHidden: true }), base.replace('/page', '/v1'));
const other = await context.newPage();
await other.goto(base);
const page = await context.newPage();

/**
 * Show a page with a focused field and frame a panel into it.
 * @param {string} [query]
 * @returns {Promise<import('playwright-core').Frame>}
 */
async function framePanel (query = '&keepfocus=1') {
  await page.goto(base);
  await page.bringToFront();
  await page.evaluate((src) => {
    const field = document.createElement('input');
    field.id = 'field';
    document.body.prepend(field);
    field.focus();
    const frame = document.createElement('iframe');
    frame.id = 'framed';
    frame.src = src;
    frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
    document.body.append(frame);
  }, `${await panelUrl(sw)}${query}`);
  const panel = await (await page.waitForSelector('#framed')).contentFrame();
  await panel.waitForFunction(() => document.getElementById('more-chip')?.title);

  return panel;
}

/**
 * Switch to another tab and back, which takes the focus away and returns it to where the page had it.
 * @returns {Promise<boolean>} whether the page noticed the loss
 */
async function leaveAndReturn () {
  await other.bringToFront();
  const left = await page.waitForFunction(() => !document.hasFocus(), null, { timeout: 5000 }).then(() => true, () => false);
  await page.bringToFront();

  return left && page.waitForFunction(() => document.hasFocus(), null, { timeout: 5000 }).then(() => true, () => false);
}

const focusFrame = async (panel) => {
  await page.evaluate(() => document.getElementById('framed').focus());
  await panel.waitForFunction(() => document.hasFocus());
  await page.waitForTimeout(100);
};
const active = (frame) => frame.evaluate(() => document.activeElement?.id ?? '');
const prompt = (panel) => panel.evaluate(() => document.getElementById('prompt').textContent);

let panel = await framePanel();
await page.keyboard.type('mine');
ok('a restored panel that starts without the focus leaves it with the page', await page.inputValue('#field') === 'mine');
let left = await leaveAndReturn();
await page.keyboard.type(' too');
ok('returning to the tab with the focus in a page field keeps it there', left && await page.inputValue('#field') === 'mine too', JSON.stringify([left, await page.inputValue('#field')]));
await focusFrame(panel);
await page.keyboard.type('draft');
ok('typing lands in the composer once that panel gets the focus', await prompt(panel) === 'draft', await prompt(panel));

panel = await framePanel();
await panel.click('#toggle-history');
await panel.waitForFunction(() => document.activeElement?.id === 'history-search');
left = await leaveAndReturn();
ok('a first click on History keeps the focus in its search, also after returning to the tab', left && await active(panel) === 'history-search', await active(panel));

panel = await framePanel();
await panel.evaluate(() => {
  document.getElementById('history-view').hidden = false;
  document.getElementById('chat-view').hidden = true;
});
await focusFrame(panel);
ok('a panel that shows another view does not focus the composer', await active(panel) !== 'prompt', await active(panel));

panel = await framePanel();
await other.bringToFront();
await page.waitForFunction(() => !document.hasFocus());
await panel.evaluate(() => document.getElementById('open-options').focus());
left = await leaveAndReturn();
ok('returning to the tab keeps the focus on another control of the panel', left && await active(panel) === 'open-options', await active(panel));

panel = await framePanel('');
await panel.waitForFunction(() => document.activeElement?.id === 'prompt');
await page.click('#field');
left = await leaveAndReturn();
ok('a panel the user opened leaves the focus with a page field on return', left && await page.evaluate(() => document.activeElement.id) === 'field');
await panel.evaluate(() => document.getElementById('open-options').focus());
left = await leaveAndReturn();
ok('a panel the user opened keeps the focus on its own control on return', left && await active(panel) === 'open-options', await active(panel));

await sw.evaluate(() => chrome.storage.local.set({ providers: [], providerChain: [], providerKeys: {} }));
panel = await framePanel();
await panel.waitForSelector('#onboard:not([hidden])');
await focusFrame(panel);
ok('a panel that shows the setup card does not focus the composer', await active(panel) !== 'prompt', await active(panel));

await browser.close();
await chrome.close();
server.close();
