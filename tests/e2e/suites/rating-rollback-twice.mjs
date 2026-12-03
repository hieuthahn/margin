import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const reply = async () => (await stored()).find((entry) => entry.id === 'conv-rating2').messages.find((entry) => entry.id === 'r2-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rating2',
  title: 'Rating rollback twice',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'r2-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'r2-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rating2"] .history-item');
await panel.waitForSelector('.task-check');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let failures = 0;
  chrome.storage.local.set = async (items) => {
    if (failures < 2 && items && Object.hasOwn(items, 'conversations')) {
      failures += 1;
      await new Promise((resolve) => setTimeout(resolve, 400));
      throw new Error('transient storage failure');
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.waitForTimeout(100);
await panel.evaluate(() => document.querySelector('.reply-dislike').click());
await panel.waitForTimeout(1500);
const pressed = await panel.evaluate(() => [...document.querySelectorAll('.reply-rate')].map((button) => button.getAttribute('aria-pressed')));
ok('two failed rating saves leave both buttons unpressed', pressed.join() === 'false,false', pressed.join());

await panel.evaluate(() => document.querySelector('.task-check').click());
await panel.waitForTimeout(700);
const after = await reply();
ok('a later tick saves without either rating that failed', after.text.includes('- [x] alpha') && after.feedback === undefined, JSON.stringify(after));

await page.close();
await context.close();
server.close();
