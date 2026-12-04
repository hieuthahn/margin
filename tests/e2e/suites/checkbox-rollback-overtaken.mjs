import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();
const reply = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? [])).find((entry) => entry.id === 'conv-tickover').messages.find((entry) => entry.id === 'to-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-tickover',
  title: 'Failed tick under an overtaken Like',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'to-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'to-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-tickover"] .history-item');
await panel.waitForSelector('.task-check');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let writes = 0;
  window.heldWrite = false;
  window.releaseWrite = () => {};
  chrome.storage.local.set = async (items) => {
    if (items && Object.hasOwn(items, 'conversations')) {
      writes += 1;
      if (writes === 1) {
        window.heldWrite = true;
        await new Promise((resolve) => {
          window.releaseWrite = resolve;
        });
        throw new Error('tick write failed');
      }
      if (items.conversations.find((entry) => entry.id === 'conv-tickover')?.messages.find((entry) => entry.id === 'to-a0')?.feedback === 'down') {
        throw new Error('dislike write failed');
      }
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelectorAll('.task-check')[0].click());
await panel.waitForFunction(() => window.heldWrite, null, { timeout: 10000 });
await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.evaluate(() => document.querySelector('.reply-dislike').click());
await panel.waitForFunction(async () => (await navigator.locks.query()).pending.filter((lock) => lock.name === 'margin:conversations').length >= 2, null, { timeout: 10000 });
await panel.evaluate(() => window.releaseWrite());
await panel.waitForFunction(async () => {
  const { held, pending } = await navigator.locks.query();

  return [...held, ...pending].every((lock) => lock.name !== 'margin:conversations');
}, null, { timeout: 10000 });
await panel.waitForTimeout(800);

const screen = await panel.evaluate(() => ({
  boxes: [...document.querySelectorAll('.task-check')].map((box) => box.checked),
  rating: document.querySelector('.reply-rate[aria-pressed="true"]')?.dataset.rating ?? null,
}));
const stored = await reply();
ok('the failed tick is unticked on screen', screen.boxes[0] === false, JSON.stringify(screen.boxes));
ok('storage does not hold the failed tick', stored?.text.includes('- [ ] alpha'), stored?.text);
ok('the Like saved after the failed tick stays on screen', screen.rating === 'up', String(screen.rating));
ok('the Like saved after the failed tick stays in storage', stored?.feedback === 'up', JSON.stringify(stored));

await page.close();
await context.close();
server.close();
