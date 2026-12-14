import assert from 'node:assert/strict';
import { launch } from '../subscription-fixture.mjs';

const { context, open, read, sw } = await launch({ reply: { installed: { antigravity: true }, chatgpt: [], claude: [] } });
try {
  const before = await read();
  const page = await open();
  page.setDefaultTimeout(3500);
  await page.waitForSelector('.plan-installed');
  const trigger = page.locator('#onboard .agy-open');
  assert.match(await trigger.innerText(), /Antigravity/);
  assert.equal(await page.evaluate(() => globalThis.requests.some((type) => type.startsWith('agy-')) || globalThis.grants > 0), false);
  await page.evaluate(() => {
    globalThis.sent = [];
    globalThis.mode = 'ready';
    globalThis.allowed = false;
    chrome.runtime.connectNative = () => {
      let answer;
      return {
        onMessage: { addListener (fn) { answer = fn; } },
        onDisconnect: { addListener () {} },
        disconnect () { globalThis.closedPorts = (globalThis.closedPorts ?? 0) + 1; },
        postMessage (request) {
          globalThis.sent.push(request);
          const reply = (data) => queueMicrotask(() => answer({ type: 'agy', ...data }));
          if (request.type === 'ping' && globalThis.mode === 'slow') {
            globalThis.latePong = () => reply({ type: 'pong', agy: true });
            return;
          }
          if (request.type === 'ping') return reply({ type: 'pong', agy: globalThis.mode !== 'old' });
          if (globalThis.mode === 'hang') { globalThis.finish = () => reply({ text: 'LATE RESULT' }); return; }
          if (globalThis.mode === 'missing') return reply({ error: globalThis.mode, message: 'secret' });
          if (globalThis.mode === 'partial') return reply({ groups: [0, 1].map((remaining) => ({
            name: 'Group ' + remaining, buckets: [{ window: 'weekly', remaining }],
          })) });
          if (request.type === 'agy-usage') return reply({ groups: [{
            name: 'Gemini Models', buckets: [{ window: '5h', remaining: globalThis.mode === 'limit' ? 0 : 0.5, resetAt: Date.now() + 100000 }],
          }] });
          if (globalThis.mode === 'failure') return reply({ error: 'failed', message: 'secret' });
          return reply({ text: '<img src=x> safe response' });
        },
      };
    };
  });
  await trigger.click();
  const dialog = page.locator('dialog.agy');
  const check = dialog.locator('.agy-check');
  const status = dialog.locator('[role=status]');
  const task = dialog.locator('textarea');
  const run = dialog.locator('.agy-run');
  assert.deepEqual(await page.evaluate(() => globalThis.sent), []);
  await check.click();
  await dialog.locator('.is-error').waitFor();
  assert.deepEqual(await page.evaluate(() => globalThis.sent), []);
  assert.equal(await run.isDisabled(), true);
  const connect = async (mode) => {
    await page.evaluate((value) => { globalThis.allowed = true; globalThis.mode = value; }, mode);
    await check.click();
    await page.waitForFunction(() => !document.querySelector('.agy-check').disabled);
  };
  await connect('old');
  assert.deepEqual(await page.evaluate(() => globalThis.sent), [{ type: 'ping' }]);
  await connect('missing');
  assert.match(await status.innerText(), /agy/);
  assert.doesNotMatch(await dialog.innerText(), /secret/);
  await connect('limit');
  await task.fill('Only this task');
  assert.equal(await run.isDisabled(), true);
  await connect('partial');
  assert.match(await status.innerText(), /agy/);
  await connect('ready');
  assert.match(await dialog.innerText(), /Gemini Models/);
  assert.match(await dialog.innerText(), /50%/);
  await task.fill('   ');
  assert.equal(await run.isDisabled(), true);
  await task.fill('Only this task');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: 'agy-connected.png', animations: 'disabled' });
  await run.click();
  await dialog.locator('.agy-result:not(:empty)').waitFor();
  assert.match(await dialog.innerText(), /<img src=x> safe response/);
  assert.equal(await dialog.locator('img').count(), 0);
  assert.deepEqual(await page.evaluate(() => globalThis.sent.filter((x) => x.type === 'agy-run')), [{ type: 'agy-run', task: 'Only this task' }]);
  await page.emulateMedia({ colorScheme: 'dark' });
  await connect('ready');
  await page.evaluate(() => { globalThis.mode = 'hang'; });
  await run.click();
  await page.waitForFunction(() => globalThis.finish);
  assert.equal(await check.isDisabled(), true);
  assert.equal(await run.isDisabled(), true);
  assert.equal(await task.isEditable(), false);
  await page.screenshot({ path: 'agy-pending-dark.png' });
  const ports = await page.evaluate(() => globalThis.closedPorts);
  await dialog.locator('.agy-cancel').click();
  await page.evaluate(() => globalThis.finish());
  assert.equal(await page.evaluate(() => globalThis.closedPorts), ports + 1);
  assert.doesNotMatch(await dialog.innerText(), /LATE RESULT/);
  await connect('ready');
  await page.evaluate(() => { globalThis.mode = 'failure'; });
  await run.click();
  await dialog.locator('.is-error').waitFor();
  assert.equal(await task.inputValue(), 'Only this task');
  assert.doesNotMatch(await dialog.innerText(), /secret/);
  assert.equal(await dialog.locator('.agy-result').innerText(), '');
  await task.selectText();
  await page.screenshot({ path: 'agy-error-dark.png' });
  await connect('ready');
  const messages = await page.evaluate(() => { globalThis.allowed = false; return globalThis.sent.length; });
  await run.click();
  await dialog.locator('.is-error').waitFor();
  assert.equal(await page.evaluate(() => globalThis.sent.length), messages);
  await page.evaluate(() => {
    chrome.permissions.request = () => new Promise((resolve) => { globalThis.allowLater = resolve; });
  });
  await check.click();
  await page.waitForFunction(() => globalThis.allowLater);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.agy', { state: 'detached' });
  await page.evaluate(() => globalThis.allowLater(true));
  assert.equal(await page.evaluate(() => globalThis.sent.length), messages);
  assert.equal(await dialog.isVisible(), false);
  assert.deepEqual(await read(), before);
  await trigger.click();
  await page.evaluate(() => { chrome.permissions.request = async () => true; globalThis.allowed = true; });
  await connect('ready');
  await task.fill('Cancelled before the host is ready');
  await page.evaluate(() => { globalThis.mode = 'slow'; });
  await run.click();
  await page.waitForFunction(() => globalThis.latePong);
  await page.evaluate(() => {
    document.querySelector('dialog.agy').close();
    globalThis.latePong();
  });
  assert.equal(await page.evaluate(() => globalThis.sent.at(-1).type), 'ping');
  await page.close();
  await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'chatgpt', enabled: true }] }));
  const chat = await open();
  await chat.click('#tools-chip');
  await chat.screenshot({ path: 'agy-menu.png', animations: 'disabled' });
  const sizes = await chat.$$eval('#tools-pop .agy-open, #tools-pop .tools-manage', (rows) => rows.map((row) => [row.offsetHeight, row.querySelector('svg').getBoundingClientRect().width]));
  assert.equal(sizes.length, 2);
  assert.deepEqual(sizes[0], sizes[1]);
  await chat.click('#tools-pop .agy-open');
  assert.equal(await chat.isVisible('dialog.agy'), true);
  const options = await open('options.html#providers');
  await options.click('#pane-providers .agy-open');
  assert.equal(await options.isVisible('dialog.agy'), true);
  console.log('PASS Antigravity consent, quota, isolation, cancellation, recovery and entry points passed');
} finally {
  await context.close();
}
