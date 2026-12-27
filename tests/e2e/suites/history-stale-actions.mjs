import { setup, ok } from '../harness.mjs';

const { context, sw, panel, server, port, chats } = await setup();
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const now = Date.now() - 5000;
const seed = (id) => ({
  id,
  title: `Chat ${id}`,
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 3000,
  updatedAt: now,
  messages: [
    { role: 'user', text: 'First question', sentAt: now - 2000 },
    { role: 'assistant', text: 'First reply' },
    { role: 'user', text: 'Second question', sentAt: now - 1000 },
    { role: 'assistant', text: 'Second reply' },
  ],
});
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [seed('conv-stale')]);
const open = async (id) => {
  await panel.click('#toggle-history');
  await panel.click(`.history-row[data-id="${id}"] .history-item`);
  await panel.waitForFunction(() => document.querySelectorAll('.message.user').length === 2);
};
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
await open('conv-stale');

await sw.evaluate(async () => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.map((entry) => ({ ...entry, rev: (entry.rev ?? 0) + 3, updatedAt: 1, messages: entry.messages.slice(0, 2) })) });
});
const beforeCalls = chats().length;
await panel.evaluate(() => { document.querySelectorAll('.message.user')[1].querySelector('.user-retry').click(); });
await panel.waitForTimeout(800);
const afterStale = (await stored()).find((entry) => entry.id === 'conv-stale');
ok('Retry on a conversation that changed elsewhere sends nothing and returns false', chats().length === beforeCalls, `calls ${chats().length - beforeCalls}`);
ok('that Retry leaves the newer stored conversation untouched', afterStale.messages.length === 2 && afterStale.rev === 3, JSON.stringify(afterStale.messages.map((message) => message.text)));

await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [seed('conv-fail')]);
await panel.click('#new-chat');
await open('conv-fail');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let failed = false;
  chrome.storage.local.set = async (items) => {
    if (!failed && items && Object.hasOwn(items, 'conversations')) {
      failed = true;
      throw new Error('transient storage failure');
    }

    return rawSet(items);
  };
});
const callsBeforeFailure = chats().length;
await panel.evaluate(() => { document.querySelectorAll('.message.user')[1].querySelector('.user-retry').click(); });
await panel.waitForTimeout(800);
const afterFailure = await panel.evaluate(() => ({ messages: document.querySelectorAll('.message').length, retryDisabled: document.querySelectorAll('.message.user')[1]?.querySelector('.user-retry')?.disabled }));
ok('a storage failure during Retry puts the messages back in the thread', afterFailure.messages === 4 && afterFailure.retryDisabled === false && chats().length === callsBeforeFailure, JSON.stringify(afterFailure));
ok('a storage failure during Retry leaves storage unchanged', (await stored()).find((entry) => entry.id === 'conv-fail').messages.length === 4);

await panel.evaluate(() => { document.querySelectorAll('.message.user')[1].querySelector('.user-retry').click(); });
await idle();
const readRetried = async () => (await stored()).find((entry) => entry.id === 'conv-fail');
let retried = await readRetried();
for (let i = 0; i < 100 && (chats().length === callsBeforeFailure || retried.messages.at(-1).role !== 'assistant'); i += 1) {
  await panel.waitForTimeout(100);
  retried = await readRetried();
}
await panel.waitForTimeout(300);
retried = await readRetried();
ok('Retry works again after the storage failure and saves the new reply', chats().length === callsBeforeFailure + 1 && retried.messages.filter((message) => message.role === 'user').length === 2 && retried.messages.at(-1).role === 'assistant', JSON.stringify(retried.messages.map((message) => message.role)));

await context.close();
server.close();
