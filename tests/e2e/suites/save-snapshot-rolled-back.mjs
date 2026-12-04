import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();
const stored = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? [])).find((entry) => entry.id === 'conv-snaprb');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-snaprb',
  title: 'Snapshot after a rolled back save',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'sr-u0', role: 'user', text: 'First question', sentAt: now - 900 },
    { id: 'sr-a0', role: 'assistant', text: 'First answer' },
    { id: 'sr-u1', role: 'user', text: 'Second question', sentAt: now - 500 },
    { id: 'sr-a1', role: 'assistant', text: 'Second answer' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-snaprb"] .history-item');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 2);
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
        throw new Error('retry write failed');
      }
      const written = items.conversations.find((entry) => entry.id === 'conv-snaprb');
      if (written?.messages.find((entry) => entry.id === 'sr-a0')?.feedback === 'down') {
        throw new Error('dislike write failed');
      }
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelectorAll('.message.user')[1].querySelector('.user-retry').click());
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
  messages: document.querySelectorAll('.message.user, .message.assistant').length,
  rating: document.querySelector('.reply-rate[aria-pressed="true"]')?.dataset.rating ?? null,
}));
const after = await stored();
ok('the failed Retry puts all four messages back on screen', screen.messages === 4, String(screen.messages));
ok('storage keeps the messages the screen shows', after?.messages.length === screen.messages, JSON.stringify(after?.messages.map((entry) => entry.id)));
ok('storage keeps the rating the screen shows', (after?.messages.find((entry) => entry.id === 'sr-a0')?.feedback ?? null) === screen.rating, `${JSON.stringify(after?.messages.find((entry) => entry.id === 'sr-a0'))} vs ${screen.rating}`);
ok('the failed Dislike leaves the saved Like on screen', screen.rating === 'up', String(screen.rating));
ok('storage keeps the saved Like after the failed Dislike', after?.messages.find((entry) => entry.id === 'sr-a0')?.feedback === 'up', JSON.stringify(after?.messages.find((entry) => entry.id === 'sr-a0')));
ok('storage keeps all four messages after the failed Retry', JSON.stringify(after?.messages.map((entry) => entry.id)) === JSON.stringify(['sr-u0', 'sr-a0', 'sr-u1', 'sr-a1']), JSON.stringify(after?.messages.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
