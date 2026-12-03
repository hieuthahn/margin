import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-retry',
  title: 'Retry first',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [{ id: 'rf-u0', role: 'user', text: 'Only question', sentAt: now - 500 }],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-retry"] .history-item');
await panel.waitForSelector('.message.user');
await sw.evaluate(async () => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.map((entry) => ({ ...entry, rev: 2, title: 'Newer elsewhere' })) });
});

await panel.hover('.message.user');
await panel.click('.message.user .user-retry');
await panel.waitForTimeout(1500);

const after = await stored();
ok('Retry on the first message keeps a newer stored version', after.length === 1 && after[0].title === 'Newer elsewhere' && after[0].rev === 2, JSON.stringify(after.map((entry) => [entry.id, entry.rev, entry.title])));
const tombstones = await sw.evaluate(async () => (await chrome.storage.local.get('conversationTombstones')).conversationTombstones ?? []);
ok('Retry on the first message leaves no tombstone for the newer version', tombstones.length === 0, String(tombstones.length));

await page.close();
await context.close();
server.close();
