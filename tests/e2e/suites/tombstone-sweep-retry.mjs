import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const tombstones = () => sw.evaluate(async () => (await chrome.storage.local.get('conversationTombstones')).conversationTombstones ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-sweep-retry',
  title: 'Retry sweep',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [{ id: 'sr-u0', role: 'user', text: 'Only question', sentAt: now - 500 }],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-sweep-retry"] .history-item');
await panel.waitForSelector('.message.user');
await panel.hover('.message.user');
await panel.click('.message.user .user-retry');
await panel.waitForTimeout(1000);
ok('Retry on the first message recorded a tombstone', (await tombstones()).length === 1);

await panel.waitForTimeout(9500);
const left = await tombstones();
ok('the old question is gone from storage after the window with the panel left open', left.length === 0, JSON.stringify(left.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
