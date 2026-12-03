import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const reply = async () => (await stored()).find((entry) => entry.id === 'conv-newchat').messages.find((entry) => entry.id === 'nc-a0');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-newchat',
  title: 'New chat during save',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'nc-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'nc-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-newchat"] .history-item');
await panel.waitForSelector('.task-check');
await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversations') {
      await new Promise((resolve) => setTimeout(resolve, 600));
    }

    return rawGet(keys);
  };
});

await panel.evaluate(() => document.querySelector('.task-check').click());
await panel.waitForTimeout(100);
await panel.evaluate(() => document.getElementById('new-chat')?.click());
await panel.waitForTimeout(100);
await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-newchat"] .history-item');
await panel.waitForTimeout(2500);
await panel.waitForSelector('.task-check');

const held = () => sw.evaluate(async () => (await navigator.locks.query()).held.map((lock) => lock.name).filter((name) => name.startsWith('margin:claim:')));
ok('the tick saved before the chat was reopened reaches storage', (await reply()).text.includes('- [x] alpha'), (await reply()).text);
ok('the reopened chat keeps its claim', (await held()).includes('margin:claim:conv-newchat'), JSON.stringify(await held()));

await panel.evaluate(() => document.querySelectorAll('.task-check')[1].click());
await panel.waitForTimeout(2000);
ok('a tick in the reopened chat is saved', (await reply()).text.includes('- [x] beta'), (await reply()).text);

await page.close();
await context.close();
server.close();
