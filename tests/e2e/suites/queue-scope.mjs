import { setup, ok } from '../harness.mjs';

const { context, sw, panel, server, port, chats } = await setup({ model: 'slow' });
const send = async (text) => {
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};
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
    { role: 'user', text: 'Existing question', sentAt: now - 500 },
    { role: 'assistant', text: 'Existing reply' },
  ],
}]);

await send('First streaming question');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await send('Queued for first chat');
await panel.waitForSelector('.queued');

const beforeNewChat = chats().length;
await panel.click('#new-chat');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(600);

const sentAfterNewChat = chats().slice(beforeNewChat).map((entry) => JSON.stringify(entry.json));
ok('New chat clears the queue UI', await panel.$eval('#queue', (el) => el.hidden) && (await panel.$$('.queued')).length === 0);
ok('New chat does not send the queued message', !sentAfterNewChat.some((body) => body.includes('Queued for first chat')), JSON.stringify(sentAfterNewChat));

await send('Second streaming question');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await send('Queued before switch');
await panel.waitForSelector('.queued');

const beforeSwitch = chats().length;
await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-other"]');
await panel.click('.history-row[data-id="conv-other"] .history-item');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(600);

const sentAfterSwitch = chats().slice(beforeSwitch).map((entry) => JSON.stringify(entry.json));
const otherConv = (await stored()).find((c) => c.id === 'conv-other');
ok('Switching conversation clears the queue UI', await panel.$eval('#queue', (el) => el.hidden) && (await panel.$$('.queued')).length === 0);
ok('Switching conversation does not send the queued message', !sentAfterSwitch.some((body) => body.includes('Queued before switch')) && otherConv?.messages.length === 2, JSON.stringify({ sentAfterSwitch, count: otherConv?.messages.length }));

await panel.click('#new-chat');
await send('Third streaming question');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel.fill('#prompt', '/summary');
await panel.press('#prompt', 'Escape');
await panel.press('#prompt', 'Enter');
await send('Follow-up after summary');
await panel.waitForFunction(() => !document.body.classList.contains('busy') && document.getElementById('queue').hidden, null, { timeout: 30000 });
await panel.waitForTimeout(300);

const allSent = chats().map((entry) => JSON.stringify(entry.json));
ok('Queued /summary still drains the follow-up queued behind it', allSent.some((body) => body.includes('Follow-up after summary')), String(allSent.length));

await context.close();
server.close();
