import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const writable = (frame) => frame.evaluate(() => !document.getElementById('composer').inert && document.getElementById('readonly-bar').hidden);
const promptHas = (frame, text) => frame.evaluate((value) => document.getElementById('prompt').textContent.includes(value), text);
const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-empty',
  title: 'Empty chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [],
}]);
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

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-empty"] .history-item');
for (let tries = 0; tries < 60 && !await writable(panel); tries += 1) {
  await sleep(100);
}
ok('the first panel holds the stored empty chat', await writable(panel));

const extra = await context.newPage();
await extra.goto(`http://localhost:${port}/page`);
await extra.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, `${await panelUrl(sw, 1)}&gate=1`);
const second = await (await extra.waitForSelector('#crest')).contentFrame();
await second.waitForSelector('.preset');
await second.waitForFunction(() => window.claimAsked === true, null, { timeout: 10000 });

const typed = 'Typed while the claim waits';
await second.fill('#prompt', typed);
await second.press('#prompt', 'Enter');
await sleep(600);
ok('Enter on a resumed empty chat keeps the typed text while its claim waits', await promptHas(second, typed));
const shown = await second.evaluate(() => [...document.querySelectorAll('.message.user')].map((node) => node.textContent.trim()));
ok('the waiting panel shows no sent question', !shown.some((text) => text.includes(typed)), JSON.stringify(shown));
ok('storage keeps the chat empty', (await stored()).find((entry) => entry.id === 'conv-empty').messages.length === 0);
await second.evaluate(() => window.openGate());
await second.waitForSelector('#readonly-bar:not([hidden])', { timeout: 10000 });
await sleep(500);
ok('a refused claim leaves the typed text in the composer', await promptHas(second, typed));
ok('storage still keeps the chat empty after the refusal', (await stored()).find((entry) => entry.id === 'conv-empty').messages.length === 0);

await extra.close();
await context.close();
server.close();
