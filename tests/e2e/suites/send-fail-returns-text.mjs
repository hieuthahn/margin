import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port, chats } = await setup();
const stored = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? [])).find((entry) => entry.id === 'conv-sendfail');

const now = Date.now() - 60000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-sendfail',
  title: 'Send that fails to save',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'sf-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'sf-a0', role: 'assistant', text: 'First answer' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-sendfail"] .history-item');
await panel.waitForSelector('.reply-like');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  chrome.storage.local.set = async (items) => {
    if (items && Object.hasOwn(items, 'conversations')) {
      throw new Error('send write failed');
    }

    return rawSet(items);
  };
});
const before = chats().length;
await panel.fill('#prompt', 'Follow-up question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.error'), null, { timeout: 15000 }).catch(() => {});
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(800);

const screen = await panel.evaluate(() => ({
  users: [...document.querySelectorAll('.message.user')].map((element) => element.textContent.trim()),
  errors: document.querySelectorAll('.message.error').length,
  composer: document.querySelector('#prompt')?.value ?? document.querySelector('#prompt')?.textContent ?? '',
}));
const after = await stored();
ok('a send whose save fails leaves the question off the thread', screen.users.length === 1 && screen.users[0].startsWith('First question'), JSON.stringify(screen.users));
ok('the unsaved question goes back into the composer', screen.composer.includes('Follow-up question'), JSON.stringify(screen.composer));
ok('the panel says the message was not saved', screen.errors === 1, String(screen.errors));
ok('the provider is never called for the unsaved question', chats().length === before, `${before} -> ${chats().length}`);
ok('storage keeps the chat as it was', JSON.stringify(after?.messages.map((entry) => entry.id)) === '["sf-u0","sf-a0"]', JSON.stringify(after?.messages.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
