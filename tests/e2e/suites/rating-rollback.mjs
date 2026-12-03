import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const reply = async () => (await stored()).find((entry) => entry.id === 'conv-rating').messages.find((entry) => entry.id === 'rt-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rating',
  title: 'Rating rollback',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'rt-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'rt-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rating"] .history-item');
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

await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.waitForTimeout(500);
const pressed = await panel.evaluate(() => document.querySelector('.reply-like').getAttribute('aria-pressed'));
ok('a failed Like save unpresses the button', pressed === 'false', pressed);
ok('a failed Like save leaves the stored reply unrated', (await reply()).feedback === undefined, JSON.stringify(await reply()));

await panel.evaluate(() => document.querySelector('.task-check').click());
await panel.waitForTimeout(700);
const after = await reply();
ok('a later tick saves without the rating that failed', after.text.includes('- [x] alpha') && after.feedback === undefined, JSON.stringify(after));

await panel.evaluate(() => document.querySelector('.reply-dislike').click());
await panel.waitForTimeout(500);
ok('a Dislike after the failure saves normally', (await reply()).feedback === 'down', JSON.stringify(await reply()));

await page.close();
await context.close();
server.close();
