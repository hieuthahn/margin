import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();
const stored = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? [])).find((entry) => entry.id === 'conv-rwsend');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rwsend',
  title: 'Rewind while sending',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: { claude: 'sess-1' },
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'rs-u0', role: 'user', text: 'First question', sentAt: now - 900 },
    { id: 'rs-a0', role: 'assistant', text: 'First answer' },
    { id: 'rs-u1', role: 'user', text: 'Second question', sentAt: now - 500 },
    { id: 'rs-a1', role: 'assistant', text: 'Second answer' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rwsend"] .history-item');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 2);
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
        throw new Error('rewind write failed');
      }
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelectorAll('.message.user')[1].querySelector('.user-retry').click());
await panel.waitForFunction(() => window.heldWrite, null, { timeout: 10000 });
await panel.fill('#prompt', 'New question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(async () => (await navigator.locks.query()).pending.some((lock) => lock.name === 'margin:conversations'), null, { timeout: 10000 });
await panel.evaluate(() => window.releaseWrite());
await panel.waitForFunction(() => [...document.querySelectorAll('.message.assistant .reply-actions')].length === 3 && !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(500);

const screen = await panel.evaluate(() => [...document.querySelectorAll('.message.user, .message.assistant')].map((node) => (node.classList.contains('user') ? `user:${node.querySelector('.user-text')?.textContent ?? node.firstChild?.textContent ?? ''}` : 'assistant')));
const after = await stored();
const kept = after?.messages.filter((entry) => entry.role === 'user' || entry.role === 'assistant').map((entry) => (entry.role === 'user' ? `user:${entry.text}` : 'assistant'));
ok('storage keeps the message sent while the rewind failed', after?.messages.some((entry) => entry.text === 'New question'), JSON.stringify(kept));
ok('storage keeps the messages the failed rewind put back', ['rs-u0', 'rs-a0', 'rs-u1', 'rs-a1'].every((id) => after?.messages.some((entry) => entry.id === id)), JSON.stringify(after?.messages.map((entry) => entry.id)));
ok('the screen shows the messages in the order storage keeps them', JSON.stringify(screen) === JSON.stringify(kept), `${JSON.stringify(screen)} vs ${JSON.stringify(kept)}`);
ok('the failed rewind keeps the stored sessions', after?.sessions?.claude === 'sess-1', JSON.stringify(after?.sessions));

await page.close();
await context.close();
server.close();
