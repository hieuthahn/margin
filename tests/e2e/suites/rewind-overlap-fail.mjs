import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();
const stored = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? [])).find((entry) => entry.id === 'conv-rwover');
const allIds = ['ro-u0', 'ro-a0', 'ro-u1', 'ro-a1'];

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rwover',
  title: 'Overlapping failed rewinds',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'ro-u0', role: 'user', text: 'First question', sentAt: now - 900 },
    { id: 'ro-a0', role: 'assistant', text: 'First answer' },
    { id: 'ro-u1', role: 'user', text: 'Second question', sentAt: now - 500 },
    { id: 'ro-a1', role: 'assistant', text: 'Second answer' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rwover"] .history-item');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 2);
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let writes = 0;
  window.heldWrite = false;
  window.failWrites = true;
  window.releaseWrite = () => {};
  chrome.storage.local.set = async (items) => {
    if (window.failWrites && items && Object.hasOwn(items, 'conversations')) {
      writes += 1;
      if (writes === 1) {
        window.heldWrite = true;
        await new Promise((resolve) => {
          window.releaseWrite = resolve;
        });
      }
      throw new Error('rewind write failed');
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelectorAll('.message.user')[1].querySelector('.user-retry').click());
await panel.waitForFunction(() => window.heldWrite, null, { timeout: 10000 });
await panel.evaluate(() => document.querySelectorAll('.message.user')[0].querySelector('.user-retry').click());
await panel.waitForFunction(async () => (await navigator.locks.query()).pending.some((lock) => lock.name === 'margin:conversations'), null, { timeout: 10000 });
await panel.evaluate(() => window.releaseWrite());
await panel.waitForFunction(async () => {
  const { held, pending } = await navigator.locks.query();

  return [...held, ...pending].every((lock) => lock.name !== 'margin:conversations');
}, null, { timeout: 10000 });
await panel.waitForTimeout(800);

const shownIds = () => panel.evaluate(() => [...document.querySelectorAll('.message.user, .message.assistant')].map((node) => (node.classList.contains('user') ? node.querySelector('.user-text')?.textContent ?? node.firstChild?.textContent ?? '' : 'assistant')));
const storedTexts = (entry) => entry?.messages.filter((message) => message.role === 'user' || message.role === 'assistant').map((message) => (message.role === 'user' ? message.text : 'assistant'));
const screen = await shownIds();
const after = await stored();
ok('both failed Retries put all four messages back on screen', screen.length === 4, JSON.stringify(screen));
ok('storage keeps all four messages', JSON.stringify(after?.messages.map((entry) => entry.id)) === JSON.stringify(allIds), JSON.stringify(after?.messages.map((entry) => entry.id)));
ok('the screen shows the messages storage keeps, in order', JSON.stringify(screen) === JSON.stringify(storedTexts(after)), `${JSON.stringify(screen)} vs ${JSON.stringify(storedTexts(after))}`);

await panel.evaluate(() => {
  window.failWrites = false;
});
await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.waitForFunction(async () => {
  const { held, pending } = await navigator.locks.query();

  return [...held, ...pending].every((lock) => lock.name !== 'margin:conversations');
}, null, { timeout: 10000 });
await panel.waitForTimeout(500);

const likedScreen = await shownIds();
const liked = await stored();
ok('a Like after the failed Retries keeps all four messages in storage', JSON.stringify(liked?.messages.map((entry) => entry.id)) === JSON.stringify(allIds), JSON.stringify(liked?.messages.map((entry) => entry.id)));
ok('the Like is saved', liked?.messages.find((entry) => entry.id === 'ro-a0')?.feedback === 'up', JSON.stringify(liked?.messages.find((entry) => entry.id === 'ro-a0')));
ok('the screen still matches storage after the Like', JSON.stringify(likedScreen) === JSON.stringify(storedTexts(liked)), `${JSON.stringify(likedScreen)} vs ${JSON.stringify(storedTexts(liked))}`);

await page.close();
await context.close();
server.close();
