import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup();

const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const slowConversationsRead = (frame, delayMs) => frame.evaluate((ms) => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    const result = await rawGet(keys);
    if (keys === 'conversations') {
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
    return result;
  };
  return typeof chrome.storage.local.get === 'function';
}, delayMs);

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

const now = Date.now();
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [
  makeConv('conv-a', 'Alpha', now - 1000),
  makeConv('conv-b', 'Beta', now - 2000),
  makeConv('conv-c', 'Gamma', now - 3000),
  makeConv('conv-d', 'Delta', now - 4000),
]);

const wrapped = await slowConversationsRead(panel, 200);
ok('storage read delay hook installed', wrapped);

await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-d"]');

await panel.evaluate(() => {
  document.querySelector('.history-row[data-id="conv-a"] .history-delete').click();
  document.querySelector('.history-row[data-id="conv-b"] .history-delete').click();
});
await panel.waitForFunction(() => document.querySelectorAll('.history-undo').length === 2, null, { timeout: 10000 });
await panel.waitForTimeout(600);
const afterDeletes = (await stored()).map((c) => c.id);
ok('concurrent removeConversation deletes both conversations', !afterDeletes.includes('conv-a') && !afterDeletes.includes('conv-b') && afterDeletes.includes('conv-c') && afterDeletes.includes('conv-d'), JSON.stringify(afterDeletes));

await panel.evaluate(() => {
  for (const button of document.querySelectorAll('.history-undo-button')) {
    button.click();
  }
});
await panel.waitForFunction(() => document.querySelectorAll('.history-undo').length === 0, null, { timeout: 10000 });
await panel.waitForTimeout(600);
const afterUndos = (await stored()).map((c) => c.id);
ok('concurrent saveConversation keeps both restored conversations', afterUndos.includes('conv-a') && afterUndos.includes('conv-b'), JSON.stringify(afterUndos));

await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));

const page2 = await context.newPage();
await page2.goto(`http://localhost:${port}/page`);
await page2.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw, 2));
const panel2 = await (await page2.waitForSelector('#crest')).contentFrame();
await panel2.waitForSelector('.preset');

await slowConversationsRead(panel2, 200);
await panel.click('#new-chat');
await panel.fill('#prompt', 'From panel one');
await panel2.fill('#prompt', 'From panel two');

await Promise.all([
  panel.press('#prompt', 'Enter'),
  panel2.press('#prompt', 'Enter'),
]);

await Promise.all([
  panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }),
  panel2.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }),
]);

const crossPanel = await stored();
const texts = crossPanel.flatMap((c) => c.messages.filter((m) => m.role === 'user').map((m) => m.text));
ok('concurrent saves from two panels keep both conversations', crossPanel.length === 2 && texts.includes('From panel one') && texts.includes('From panel two'), JSON.stringify({ count: crossPanel.length, texts }));

await page2.close();
await page.close();
await context.close();
server.close();
