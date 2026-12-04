import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();
const stored = async (id) => (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? [])).find((entry) => entry.id === id);

const now = Date.now() - 5000;
const chat = (id, title, at) => ({
  id,
  title,
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: at - 1000,
  updatedAt: at,
  rev: 1,
  messages: [
    { id: `${id}-u0`, role: 'user', text: `${title} question`, sentAt: at - 900 },
    { id: `${id}-a0`, role: 'assistant', text: `${title} answer` },
  ],
});
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [chat('conv-ra', 'Alpha', now), chat('conv-rb', 'Beta', now - 100)]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-ra"] .history-item');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 1);
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let writes = 0;
  window.heldWrite = false;
  window.releaseWrite = () => {};
  chrome.storage.local.set = async (items) => {
    if (items && Object.hasOwn(items, 'conversations')) {
      writes += 1;
      if (writes === 1) {
        window.heldWrite = true;
        await new Promise((resolve) => {
          window.releaseWrite = resolve;
        });
        throw new Error('retry write failed');
      }
      const written = items.conversations.find((entry) => entry.id === 'conv-rb');
      if (written?.messages.find((entry) => entry.id === 'conv-rb-a0')?.feedback === 'down') {
        throw new Error('dislike write failed');
      }
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelector('.message.user .user-retry').click());
await panel.waitForFunction(() => window.heldWrite, null, { timeout: 10000 });
await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rb"] .history-item');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-like') && document.querySelector('.message.user')?.textContent.includes('Beta'), null, { timeout: 10000 });
await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.evaluate(() => document.querySelector('.reply-dislike').click());
await panel.waitForFunction(async () => (await navigator.locks.query()).pending.filter((lock) => lock.name === 'margin:conversations').length >= 2, null, { timeout: 10000 });
await panel.evaluate(() => window.releaseWrite());
await panel.waitForFunction(async () => {
  const { held, pending } = await navigator.locks.query();

  return [...held, ...pending].every((lock) => lock.name !== 'margin:conversations');
}, null, { timeout: 10000 });
await panel.waitForTimeout(800);

const screenIds = await panel.evaluate(() => [...document.querySelectorAll('.message.user, .message.assistant')].map((element) => element.textContent.includes('Alpha') ? 'alpha' : 'beta'));
const beta = await stored('conv-rb');
const alpha = await stored('conv-ra');
ok('the other chat on screen shows only its own messages', JSON.stringify(screenIds) === '["beta","beta"]', JSON.stringify(screenIds));
ok('a failed Retry in one chat never writes its messages into another chat', JSON.stringify(beta?.messages.map((entry) => entry.id)) === '["conv-rb-u0","conv-rb-a0"]', JSON.stringify(beta?.messages.map((entry) => entry.id)));
ok('the chat whose Retry failed keeps its messages in storage', JSON.stringify(alpha?.messages.map((entry) => entry.id)) === '["conv-ra-u0","conv-ra-a0"]', JSON.stringify(alpha?.messages.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
