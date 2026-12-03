import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'm-a' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-retry-after-write',
  title: 'Retry then new chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [{ id: 'raw-u0', role: 'user', text: 'First question', sentAt: now - 500 }],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-retry-after-write"] .history-item');
await panel.waitForSelector('.message.user');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  window.releaseWrite = null;
  chrome.storage.local.set = async (items) => {
    const result = await rawSet(items);
    if (items && Object.hasOwn(items, 'conversations') && !window.releaseWrite) {
      await new Promise((resolve) => { window.releaseWrite = resolve; });
    }

    return result;
  };
});

await panel.hover('.message.user');
await panel.click('.message.user .user-retry');
await panel.waitForFunction(() => typeof window.releaseWrite === 'function');
await panel.click('#new-chat');
await panel.waitForTimeout(300);
await panel.evaluate(() => window.releaseWrite());
await panel.waitForTimeout(1500);

const users = await panel.evaluate(() => [...document.querySelectorAll('#thread .message.user')].map((element) => element.textContent.slice(0, 40)));
ok('a Retry that finishes after New chat does not ask again in the new chat', users.length === 0, JSON.stringify(users));
const after = await stored();
ok('no chat in storage holds the retried question again', after.every((entry) => entry.id === 'conv-retry-after-write' || entry.messages.length === 0), JSON.stringify(after.map((entry) => [entry.id, entry.messages.length])));

await page.close();
await context.close();
server.close();
