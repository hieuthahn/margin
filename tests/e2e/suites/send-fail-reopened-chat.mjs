import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();
const now = Date.now() - 60000;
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
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [chat('conv-la', 'Alpha', now), chat('conv-lb', 'Beta', now - 100)]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-la"] .history-item');
await panel.waitForSelector('.reply-like');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  window.heldWrite = false;
  window.releaseWrite = () => {};
  chrome.storage.local.set = async (items) => {
    if (items && Object.hasOwn(items, 'conversations') && !window.heldWrite) {
      window.heldWrite = true;
      await new Promise((resolve) => {
        window.releaseWrite = resolve;
      });
      throw new Error('send write failed');
    }

    return rawSet(items);
  };
});
await panel.fill('#prompt', 'Alpha follow-up');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => window.heldWrite, null, { timeout: 10000 });
await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-lb"] .history-item');
await panel.waitForFunction(() => document.querySelector('.message.user')?.textContent.includes('Beta'), null, { timeout: 10000 });
await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-la"] .history-item');
await panel.waitForFunction(() => document.querySelector('.message.user')?.textContent.includes('Alpha'), null, { timeout: 10000 });
await panel.evaluate(() => window.releaseWrite());
await panel.waitForTimeout(1200);

const screen = await panel.evaluate(() => ({
  composer: document.querySelector('#prompt')?.value ?? document.querySelector('#prompt')?.textContent ?? '',
  errors: document.querySelectorAll('.message.error').length,
}));
ok('a failed send returns its draft to the chat the user reopened', screen.composer.includes('Alpha follow-up'), JSON.stringify(screen.composer));
ok('the reopened chat says the message was not saved', screen.errors === 1, String(screen.errors));

await page.close();
await context.close();
server.close();
