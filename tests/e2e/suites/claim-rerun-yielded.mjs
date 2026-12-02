import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port, chats } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rerun',
  title: 'Rerun chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'rr-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'rr-a0', role: 'assistant', text: 'First reply' },
  ],
}]);
await sw.evaluate((base) => chrome.storage.local.get('providerKeys').then(({ providerKeys }) => chrome.storage.local.set({ devWaitMs: { notice: 1000, offer: 3000 }, providers: [{ id: 'gm', preset: 'gemini', label: 'Gemini', baseUrl: base, defaultModel: 'models/gemini-3.8-flash-queued', models: ['models/gemini-3.8-flash-queued', 'models/gemini-3.1-flash-lite'] }], providerKeys: { ...providerKeys, gm: 'k' }, providerChain: [{ id: 'gm', enabled: true }], taskModels: {} })), `http://127.0.0.1:${port}/v1`);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rerun"] .history-item');
await panel.waitForSelector('.reply-like');
await panel.fill('#prompt', 'Xin chào');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await page.waitForTimeout(600);

await sw.evaluate(async () => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.map((entry) => (entry.id === 'conv-rerun' ? { ...entry, rev: (entry.rev ?? 0) + 5 } : entry)) });
});
await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.waitForFunction(() => document.getElementById('composer').inert, null, { timeout: 5000 });

const switchButton = await panel.waitForSelector('.wait-switch', { timeout: 15000 });
const before = chats().length;
await switchButton.click();
await page.waitForTimeout(5000);

const saved = (await stored()).find((entry) => entry.id === 'conv-rerun');
ok('a panel that lost its claim saves no reply from a switched-model rerun', !saved.messages.some((message) => message.text.includes('Xin chào') && message.role === 'assistant'), JSON.stringify(saved.messages.map((message) => message.role)));
ok('a panel that lost its claim does not call the provider again', chats().length === before, JSON.stringify({ before, after: chats().length }));

await page.close();
await context.close();
server.close();
