import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();
const stored = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? [])).find((entry) => entry.id === 'conv-rwlike');
const allIds = ['rl-u0', 'rl-a0', 'rl-u1', 'rl-a1', 'rl-u2', 'rl-a2'];

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rwlike',
  title: 'Like between overlapping failed rewinds',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'rl-u0', role: 'user', text: 'First question', sentAt: now - 900 },
    { id: 'rl-a0', role: 'assistant', text: 'First answer' },
    { id: 'rl-u1', role: 'user', text: 'Second question', sentAt: now - 700 },
    { id: 'rl-a1', role: 'assistant', text: 'Second answer' },
    { id: 'rl-u2', role: 'user', text: 'Third question', sentAt: now - 500 },
    { id: 'rl-a2', role: 'assistant', text: 'Third answer' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rwlike"] .history-item');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 3);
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
      }
      if ((items.conversations.find((entry) => entry.id === 'conv-rwlike')?.messages.length ?? 0) < 6) {
        throw new Error('retry write failed');
      }
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelectorAll('.message.user')[2].querySelector('.user-retry').click());
await panel.waitForFunction(() => window.heldWrite, null, { timeout: 10000 });
await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.evaluate(() => document.querySelectorAll('.message.user')[1].querySelector('.user-retry').click());
await panel.waitForFunction(async () => (await navigator.locks.query()).pending.filter((lock) => lock.name === 'margin:conversations').length >= 2, null, { timeout: 10000 });
await panel.evaluate(() => window.releaseWrite());
await panel.waitForFunction(async () => {
  const { held, pending } = await navigator.locks.query();

  return [...held, ...pending].every((lock) => lock.name !== 'margin:conversations');
}, null, { timeout: 10000 });
await panel.waitForTimeout(800);

const screen = await panel.evaluate(() => ({
  texts: [...document.querySelectorAll('.message.user, .message.assistant')].map((node) => (node.classList.contains('user') ? node.querySelector('.user-text')?.textContent ?? node.firstChild?.textContent ?? '' : 'assistant')),
  rating: document.querySelector('.reply-rate[aria-pressed="true"]')?.dataset.rating ?? null,
}));
const after = await stored();
const storedTexts = after?.messages.filter((message) => message.role === 'user' || message.role === 'assistant').map((message) => (message.role === 'user' ? message.text : 'assistant'));
ok('both failed Retries put all six messages back on screen', screen.texts.length === 6, JSON.stringify(screen.texts));
ok('storage keeps all six messages', JSON.stringify(after?.messages.map((entry) => entry.id)) === JSON.stringify(allIds), JSON.stringify(after?.messages.map((entry) => entry.id)));
ok('the screen shows the messages storage keeps, in order', JSON.stringify(screen.texts) === JSON.stringify(storedTexts), `${JSON.stringify(screen.texts)} vs ${JSON.stringify(storedTexts)}`);
ok('the Like saved between the failed Retries stays on screen', screen.rating === 'up', String(screen.rating));
ok('the Like saved between the failed Retries stays in storage', after?.messages.find((entry) => entry.id === 'rl-a0')?.feedback === 'up', JSON.stringify(after?.messages.find((entry) => entry.id === 'rl-a0')));

await page.close();
await context.close();
server.close();
