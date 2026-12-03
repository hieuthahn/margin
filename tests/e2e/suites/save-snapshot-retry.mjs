import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-snap1',
  title: 'Snapshot retry',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'sn1-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'sn1-a0', role: 'assistant', text: 'First answer' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-snap1"] .history-item');
await panel.waitForSelector('.reply-like');
await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let held = false;
  let writes = 0;
  window.releaseRead = () => {};
  chrome.storage.local.get = async (keys) => {
    if (!held && keys === 'conversations') {
      held = true;
      const snapshot = await rawGet(keys);
      await new Promise((resolve) => {
        window.releaseRead = resolve;
      });

      return snapshot;
    }

    return rawGet(keys);
  };
  chrome.storage.local.set = async (items) => {
    if (items && Object.hasOwn(items, 'conversations')) {
      writes += 1;
      if (writes === 2) {
        throw new Error('tombstone write failed');
      }
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.waitForTimeout(150);
await panel.hover('.message.user');
await panel.click('.message.user .user-retry');
await panel.waitForTimeout(150);
await panel.evaluate(() => window.releaseRead());
await panel.waitForTimeout(1200);

const onScreen = await panel.evaluate(() => document.querySelectorAll('.message.user, .message.assistant').length);
const after = (await stored()).find((entry) => entry.id === 'conv-snap1');
ok('a failed Retry puts both messages back on screen', onScreen === 2, String(onScreen));
ok('storage keeps both messages the screen shows', after?.messages.length === 2, JSON.stringify(after?.messages.map((entry) => entry.id)));
ok('the Like save wrote the rating it was asked to write', after?.messages[1]?.feedback === 'up', JSON.stringify(after?.messages[1]));

await page.close();
await context.close();
server.close();
