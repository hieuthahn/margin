import { ok } from '../harness.mjs';
import { launch } from '../subscription-fixture.mjs';

const { context, open } = await launch({ storage: {
  providerChain: [{ id: 'claude', enabled: true }],
  accountSelection: { claude: ['work@example.test'] },
} });
const page = await open();
await page.waitForFunction(() => document.getElementById('onboard').hidden && !document.getElementById('composer').inert);
await page.evaluate(() => {
  globalThis.turns = [];
  chrome.runtime.connectNative = () => {
    let reply;
    const requests = [];
    return {
      onMessage: { addListener (fn) { reply = fn; } },
      onDisconnect: { addListener () {} },
      disconnect () {},
      postMessage (message) {
        requests.push(message.type);
        if (message.type === 'run') {
          globalThis.turns.push({ requests, selected: message.accountSelection?.claude });
          queueMicrotask(() => reply({ type: 'error', message: 'unexpected turn' }));
        } else if (message.type === 'ping') {
          queueMicrotask(() => reply({ type: 'pong', accountSelection: globalThis.compatible }));
        } else queueMicrotask(() => reply({ type: 'accounts', claude: [], chatgpt: [] }));
      },
    };
  };
});
const send = async (text) => {
  await page.fill('#prompt', text);
  await page.press('#prompt', 'Enter');
};
await send('private draft');
await page.waitForFunction(() => globalThis.turns.length || document.querySelector('.message.error, .error-card, .message .error') || /update the native host|cập nhật cầu nối/i.test(document.body.innerText), null, { timeout: 4500 }).catch(() => {});
ok('a legacy host cannot receive content for restricted accounts', await page.evaluate(() => !globalThis.turns.length && /update the native host|cập nhật cầu nối/i.test(document.body.innerText)));
await page.evaluate(() => { globalThis.compatible = true; });
await page.click('#new-chat');
await send('second draft');
await page.waitForFunction(() => globalThis.turns.some(({ requests }) => requests.join() === 'ping,run'), null, { timeout: 2500 }).catch(() => {});
const turns = await page.evaluate(() => globalThis.turns);
ok('a compatible host receives the selection on the same port it verified', turns.length === 1 && turns[0].requests.join() === 'ping,run' && turns[0].selected?.join() === 'work@example.test', turns);
await context.close();
