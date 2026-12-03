import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const reply = async () => (await stored()).find((entry) => entry.id === 'conv-later').messages.find((entry) => entry.id === 'lt-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-later',
  title: 'Later tick',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'lt-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'lt-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-later"] .history-item');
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

await panel.evaluate(() => document.querySelectorAll('.task-check')[0].click());
await panel.waitForTimeout(100);
await panel.evaluate(() => document.querySelectorAll('.task-check')[1].click());
await panel.waitForTimeout(1500);

const boxes = await panel.evaluate(() => [...document.querySelectorAll('.task-check')].map((box) => box.checked));
const text = (await reply()).text;
ok('a failed tick is unticked and a later successful tick stays ticked on screen', boxes[0] === false && boxes[1] === true, JSON.stringify(boxes));
ok('the later successful tick is in storage and the failed one is not', text.includes('- [ ] alpha') && text.includes('- [x] beta'), text);

await page.close();
await context.close();
server.close();
