import { setup, ok } from '../harness.mjs';

const { context, sw, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-other',
  title: 'Other chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { role: 'user', text: 'Old question in other', sentAt: now - 500 },
    { role: 'assistant', text: 'Old reply in other' },
  ],
}]);

await panel.fill('#prompt', 'Streaming question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => {
  const text = document.querySelector('.message.assistant')?.textContent?.trim() ?? '';
  return document.body.classList.contains('busy') && text.length > 0;
}, null, { timeout: 15000 });

await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-other"]');
await panel.click('.history-row[data-id="conv-other"] .history-item');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(300);

const conversations = await stored();
const other = conversations.find((c) => c.id === 'conv-other');
const asked = conversations.find((c) => c.messages.some((m) => m.text === 'Streaming question'));

ok('newly opened conversation keeps only its own messages', other?.messages.length === 2 && other.messages[1].text === 'Old reply in other', JSON.stringify(other?.messages));
ok('partial reply is saved in the conversation that asked', asked?.messages.some((m) => m.role === 'assistant' && m.text.trim().length > 0), JSON.stringify(asked?.messages));
const visibleMessages = await panel.$$eval('.message', (nodes) => nodes.map((n) => n.textContent.trim()));
ok('switched thread does not show stopped meta from the aborted stream', !visibleMessages.some((text) => text.includes('Đã dừng')), JSON.stringify(visibleMessages));

await context.close();
server.close();
