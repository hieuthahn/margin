import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-snap2',
  title: 'Snapshot rating',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'sn2-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'sn2-a0', role: 'assistant', text: 'First answer' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-snap2"] .history-item');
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
        throw new Error('second write failed');
      }
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.waitForTimeout(150);
await panel.evaluate(() => document.querySelector('.reply-dislike').click());
await panel.waitForTimeout(150);
await panel.evaluate(() => window.releaseRead());
await panel.waitForTimeout(1200);

const pressed = await panel.evaluate(() => [...document.querySelectorAll('.reply-rate')].map((button) => button.getAttribute('aria-pressed')));
const after = (await stored()).find((entry) => entry.id === 'conv-snap2');
ok('the screen shows Like after the Dislike save failed', pressed.join() === 'true,false', pressed.join());
ok('storage holds the Like the screen shows', after?.messages[1]?.feedback === 'up', JSON.stringify(after?.messages[1]));

await page.close();
await context.close();
server.close();
