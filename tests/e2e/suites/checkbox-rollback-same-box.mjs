import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const reply = async () => (await stored()).find((entry) => entry.id === 'conv-same').messages.find((entry) => entry.id === 'sm-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-same',
  title: 'Same box ticks',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'sm-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'sm-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-same"] .history-item');
await panel.waitForSelector('.task-check');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let failedOnce = false;
  chrome.storage.local.set = async (items) => {
    if (!failedOnce && items && Object.hasOwn(items, 'conversations')) {
      failedOnce = true;
      await new Promise((resolve) => setTimeout(resolve, 400));
      throw new Error('transient storage failure');
    }

    return rawSet(items);
  };
});

for (let click = 0; click < 3; click += 1) {
  await panel.evaluate(() => document.querySelectorAll('.task-check')[0].click());
  await panel.waitForTimeout(100);
}
await panel.waitForTimeout(1500);

const boxes = await panel.evaluate(() => [...document.querySelectorAll('.task-check')].map((box) => box.checked));
const text = (await reply()).text;
ok('the last click of a box decides what the screen shows, whatever an earlier save did', boxes[0] === true && boxes[1] === false, JSON.stringify(boxes));
ok('the last click of a box is what storage keeps', text.includes('- [x] alpha') && text.includes('- [ ] beta'), text);

await page.close();
await context.close();
server.close();
