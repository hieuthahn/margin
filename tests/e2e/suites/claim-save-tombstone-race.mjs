import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const reply = async () => (await stored()).find((entry) => entry.id === 'conv-handoff').messages.find((entry) => entry.id === 'hr-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-handoff',
  title: 'Hand-off race',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'hr-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'hr-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
  ],
}]);

const page2 = await context.newPage();
await page2.goto(`http://localhost:${port}/page`);
await page2.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw, 2));
const panel2 = await (await page2.waitForSelector('#crest')).contentFrame();
await panel2.waitForSelector('.preset');

for (const frame of [panel, panel2]) {
  await frame.click('#toggle-history');
  await frame.click('.history-row[data-id="conv-handoff"] .history-item');
  await frame.waitForSelector('.message.user');
}
await panel.waitForSelector('.task-check');
await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  window.tombstoneReadStarted = false;
  const released = new Promise((resolve) => {
    window.releaseTombstoneRead = resolve;
  });
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversationTombstones' && !window.tombstoneReadStarted) {
      window.tombstoneReadStarted = true;
      await released;
    }

    return rawGet(keys);
  };
});

await panel.evaluate(() => document.querySelector('.task-check').click());
await panel.waitForFunction(() => window.tombstoneReadStarted === true);
await panel2.click('#claim-here');
await panel2.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 10000 });
await panel.evaluate(() => window.releaseTombstoneRead());
await page.waitForTimeout(2500);

ok('a tick whose save was reading tombstones when the panel yielded is not written', (await reply()).text.includes('- [ ] alpha'), (await reply()).text);
const states = [await panel.evaluate(() => document.getElementById('composer').inert), await panel2.evaluate(() => document.getElementById('composer').inert)];
ok('after the lost save only the panel that holds the claim writes, tombstone read delayed', states[0] === true && states[1] === false, JSON.stringify(states));

await panel2.evaluate(() => document.querySelector('.task-check').click());
await panel2.waitForTimeout(900);
ok('the new writer saves its own tick', (await reply()).text.includes('- [x] alpha'), (await reply()).text);

await page2.close();
await page.close();
await context.close();
server.close();
