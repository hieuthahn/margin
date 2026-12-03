import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, server, port, chats } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const promptHas = (frame, text) => frame.evaluate((value) => document.getElementById('prompt').textContent.includes(value), text);
await context.addInitScript(() => {
  if (!location.search.includes('gate=1')) {
    return;
  }
  const real = navigator.locks.request.bind(navigator.locks);
  window.gate = new Promise((resolve) => {
    window.openGate = resolve;
  });
  navigator.locks.request = async (name, ...rest) => {
    if (name.startsWith('margin:claim:')) {
      window.claimAsked = true;
      await window.gate;
    }

    return real(name, ...rest);
  };
});

const extra = await context.newPage();
await extra.goto(`http://localhost:${port}/page`);
await extra.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, `${await panelUrl(sw, 2)}&gate=1`);
const gated = await (await extra.waitForSelector('#crest')).contentFrame();
await gated.waitForSelector('.preset');
await gated.waitForFunction(() => window.gate !== undefined);

const queued = 'Follow-up typed while the claim waits';
await gated.fill('#prompt', 'First question of a new chat');
await gated.press('#prompt', 'Enter');
await gated.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await gated.fill('#prompt', queued);
await gated.press('#prompt', 'Enter');
ok('the follow-up waits in the queue while the claim is pending', await gated.waitForSelector('.queued', { timeout: 5000 }).then(() => true, () => false));
await gated.waitForFunction(() => window.claimAsked === true, null, { timeout: 10000 });
await sleep(900);
await gated.evaluate(() => window.openGate());
await gated.waitForSelector('#readonly-bar:not([hidden])', { timeout: 10000 });
await sleep(1500);

ok('the refused panel stops draining the queue', (await gated.$$('.queued')).length === 0);
ok('the queued text returns to the composer', await promptHas(gated, queued));
ok('the follow-up is never sent', !chats().some((entry) => JSON.stringify(entry.json).includes(queued)));
ok('the follow-up is never stored', !(await stored()).some((entry) => JSON.stringify(entry).includes(queued)));

await extra.close();
await context.close();
server.close();
