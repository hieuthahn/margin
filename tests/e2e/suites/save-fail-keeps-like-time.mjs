import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();
const stored = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? [])).find((entry) => entry.id === 'conv-liketime');

const now = Date.now() - 60000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-liketime',
  title: 'Like while a send fails',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [
    { id: 'lt-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'lt-a0', role: 'assistant', text: 'First answer' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-liketime"] .history-item');
await panel.waitForSelector('.reply-like');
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
        throw new Error('send write failed');
      }
    }

    return rawSet(items);
  };
});

await panel.fill('#prompt', 'Follow-up question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => window.heldWrite, null, { timeout: 10000 });
await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.waitForFunction(async () => (await navigator.locks.query()).pending.some((lock) => lock.name === 'margin:conversations'), null, { timeout: 10000 });
await panel.evaluate(() => window.releaseWrite());
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(800);

const after = await stored();
ok('the Like saved after the failed send', after?.messages.find((entry) => entry.id === 'lt-a0')?.feedback === 'up', JSON.stringify(after?.messages));
ok('the failed send left no message in storage', !after?.messages.some((entry) => entry.text === 'Follow-up question'), JSON.stringify(after?.messages.map((entry) => entry.text)));
ok('the failed send did not undo the time the Like saved', after?.updatedAt > now, `${after?.updatedAt} vs ${now}`);
const pressed = await panel.evaluate(() => document.querySelector('.reply-like')?.getAttribute('aria-pressed'));
ok('the Like stays pressed on screen', pressed === 'true', String(pressed));

await page.close();
await context.close();
server.close();
