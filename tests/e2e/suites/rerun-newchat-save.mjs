import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port, chats } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rerun-new',
  title: 'Rerun then New chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'rn-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'rn-a0', role: 'assistant', text: 'First reply' },
  ],
}]);
await sw.evaluate((base) => chrome.storage.local.get('providerKeys').then(({ providerKeys }) => chrome.storage.local.set({ devWaitMs: { notice: 1000, offer: 3000 }, providers: [{ id: 'gm', preset: 'gemini', label: 'Gemini', baseUrl: base, defaultModel: 'models/gemini-3.8-flash-queued', models: ['models/gemini-3.8-flash-queued', 'models/gemini-3.1-flash-lite'] }], providerKeys: { ...providerKeys, gm: 'k' }, providerChain: [{ id: 'gm', enabled: true }], taskModels: {} })), `http://127.0.0.1:${port}/v1`);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rerun-new"] .history-item');
await panel.waitForSelector('.reply-like');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  window.releaseOverride = null;
  chrome.storage.local.set = async (items) => {
    if (items && Object.hasOwn(items, 'modelOverride')) {
      await new Promise((resolve) => {
        window.releaseOverride = resolve;
      });
    }

    return rawSet(items);
  };
});
await panel.fill('#prompt', 'Old question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });

const switchButton = await panel.waitForSelector('.wait-switch', { timeout: 15000 });
await switchButton.click();
await panel.waitForFunction(() => window.releaseOverride !== null, null, { timeout: 5000 });
const before = chats().length;
await panel.evaluate(() => document.getElementById('new-chat').click());
await panel.waitForTimeout(500);
await panel.evaluate(() => window.releaseOverride());
await page.waitForTimeout(4000);

ok('a switched-model rerun does not ask the old question after New chat', chats().length === before, JSON.stringify({ before, after: chats().length }));
const shown = await panel.evaluate(() => [...document.querySelectorAll('.message')].map((message) => message.className));
ok('the new chat shows no answer to a question it never had', !shown.some((name) => name.includes('assistant')), JSON.stringify(shown));
const saved = await stored();
ok('the old question is stored once', saved.find((entry) => entry.id === 'conv-rerun-new').messages.filter((message) => message.text === 'Old question').length === 1, JSON.stringify(saved.map((entry) => entry.messages.map((message) => message.text))));

await page.close();
await context.close();
server.close();
