import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'm-a' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now();
const makeConv = (id, title, updatedAt) => ({
  id,
  title,
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: updatedAt - 1000,
  updatedAt,
  messages: [
    { role: 'user', text: `Question ${title}`, sentAt: updatedAt - 500 },
    { role: 'assistant', text: `Answer ${title}` },
  ],
});

await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [
  makeConv('fb-a', 'Alpha', now - 1000),
  makeConv('fb-b', 'Beta', now - 2000),
  makeConv('fb-c', 'Gamma', now - 3000),
]);

await panel.evaluate(() => {
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    const result = await rawGet(keys);
    if (keys === 'conversations') {
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
    return result;
  };
});

await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="fb-c"]');

await panel.evaluate(() => {
  document.querySelector('.history-row[data-id="fb-a"] .history-delete').click();
  document.querySelector('.history-row[data-id="fb-b"] .history-delete').click();
});
await panel.waitForFunction(() => document.querySelectorAll('.history-undo').length === 2, null, { timeout: 10000 });
await panel.waitForTimeout(500);

const remaining = (await stored()).map((c) => c.id);
ok('in-module fallback serializes concurrent deletes when navigator.locks is missing', !remaining.includes('fb-a') && !remaining.includes('fb-b') && remaining.includes('fb-c'), JSON.stringify(remaining));

await panel.evaluate(() => {
  for (const button of document.querySelectorAll('.history-undo-button')) {
    button.click();
  }
});
await panel.waitForFunction(() => document.querySelectorAll('.history-undo').length === 0, null, { timeout: 10000 });
await panel.waitForTimeout(500);

const restored = (await stored()).map((c) => c.id);
ok('in-module fallback serializes concurrent undos when navigator.locks is missing', restored.includes('fb-a') && restored.includes('fb-b') && restored.includes('fb-c'), JSON.stringify(restored));

await page.close();
await context.close();
server.close();
