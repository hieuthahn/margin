import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const reply = async () => (await stored()).find((entry) => entry.id === 'conv-rollback').messages.find((entry) => entry.id === 'rb-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rollback',
  title: 'Rollback ticks',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'rb-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'rb-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rollback"] .history-item');
await panel.waitForSelector('.task-check');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let failedOnce = false;
  chrome.storage.local.set = async (items) => {
    if (!failedOnce && items && Object.hasOwn(items, 'conversations')) {
      failedOnce = true;
      throw new Error('transient storage failure');
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelectorAll('.task-check')[0].click());
await panel.waitForTimeout(500);
ok('a failed tick save leaves the stored reply unchanged', (await reply()).text.includes('- [ ] alpha'), (await reply()).text);
const box = await panel.evaluate(() => document.querySelectorAll('.task-check')[0].checked);
ok('a failed tick save unticks the box again', box === false, String(box));

await panel.evaluate(() => document.querySelector('.reply-like')?.click());
await panel.waitForTimeout(700);
const afterLike = await reply();
ok('a later Like does not save the tick that failed', afterLike.feedback === 'up' && afterLike.text.includes('- [ ] alpha') && !afterLike.text.includes('- [x] alpha'), JSON.stringify(afterLike));

await panel.evaluate(() => document.querySelectorAll('.task-check')[1].click());
await panel.waitForTimeout(600);
const retried = await reply();
ok('a tick after the failure saves normally', retried.text.includes('- [x] beta') && retried.text.includes('- [ ] alpha'), retried.text);

await page.close();
await context.close();
server.close();
