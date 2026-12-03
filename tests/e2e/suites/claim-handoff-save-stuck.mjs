import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const reply = async () => (await stored()).find((entry) => entry.id === 'conv-hand-stuck').messages.find((entry) => entry.id === 'hs-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-hand-stuck',
  title: 'Hand-off during a stuck save',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'hs-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'hs-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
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
  await frame.click('.history-row[data-id="conv-hand-stuck"] .history-item');
  await frame.waitForSelector('.task-check');
}

await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  window.releaseRead = null;
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversations') {
      await new Promise((resolve) => {
        window.releaseRead = resolve;
      });
    }

    return rawGet(keys);
  };
});

await panel.evaluate(() => document.querySelector('.task-check').click());
await panel.waitForFunction(() => window.releaseRead !== null, null, { timeout: 5000 });
await panel2.click('#claim-here');
const started = Date.now();
const handedOver = await panel2.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 15000 }).then(() => true, () => false);
const waited = Date.now() - started;
ok('a save that never finishes does not stall the hand-off', handedOver && waited < 8000, String(waited));
await panel.evaluate(() => window.releaseRead());
await panel.waitForTimeout(1000);
const boxes = await panel2.evaluate(() => [...document.querySelectorAll('.task-check')].map((box) => box.checked));
ok('the late save of the old writer leaves the stored conversation as the asking panel read it', !(await reply()).text.includes('- [x] alpha') && boxes[0] === false, JSON.stringify(boxes));

await page2.close();
await page.close();
await context.close();
server.close();
