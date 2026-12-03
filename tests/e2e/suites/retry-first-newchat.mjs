import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-retry-new',
  title: 'Retry then new chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [{ id: 'rn-u0', role: 'user', text: 'First question', sentAt: now - 500 }],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-retry-new"] .history-item');
await panel.waitForSelector('.message.user');
await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  window.releaseTombstoneRead = null;
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversationTombstones' && !window.releaseTombstoneRead) {
      await new Promise((resolve) => { window.releaseTombstoneRead = resolve; });
    }

    return rawGet(keys);
  };
});

await panel.hover('.message.user');
await panel.click('.message.user .user-retry');
await panel.waitForFunction(() => typeof window.releaseTombstoneRead === 'function');
await panel.click('#new-chat');
await panel.waitForTimeout(300);
await panel.evaluate(() => window.releaseTombstoneRead());
await panel.waitForTimeout(1500);

ok('a refused Retry does not put the old question into the new chat', (await panel.$$('.message.user')).length === 0, await panel.evaluate(() => document.querySelector('#thread')?.textContent ?? ''));
const after = await stored();
ok('the refused Retry leaves the stored chat as it was', after.length === 1 && after[0].messages.length === 1 && after[0].rev === 1, JSON.stringify(after.map((entry) => [entry.id, entry.rev, entry.messages.length])));

await page.close();
await context.close();
server.close();
