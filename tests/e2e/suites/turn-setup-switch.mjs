import { setup, ok } from '../harness.mjs';

const { context, sw, panel, server, port } = await setup({ model: 'm-a' });

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-b',
  title: 'Conversation B',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { role: 'user', text: 'Question in B', sentAt: now - 500 },
    { role: 'assistant', text: 'Reply in B', suggestions: ['Gợi ý B1'] },
  ],
}]);

await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    const result = await rawGet(keys);
    if (keys === 'feedbackLessons') {
      window.__inRunTurnSetup = true;
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
    return result;
  };
});

await panel.fill('#prompt', 'Question in A');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => window.__inRunTurnSetup === true, null, { timeout: 10000 });

await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-b"]');
await panel.click('.history-row[data-id="conv-b"] .history-item');
await panel.waitForSelector('.message.assistant');
await panel.waitForTimeout(700);

const stateB = await panel.evaluate(() => ({
  assistants: document.querySelectorAll('.message.assistant').length,
  hasStopped: [...document.querySelectorAll('.message')].some((m) => m.textContent.includes('Đã dừng')),
  hasSuggestionB: [...document.querySelectorAll('.suggestion')].some((s) => s.textContent.includes('Gợi ý B1')),
  busy: document.body.classList.contains('busy'),
}));

ok('switching during runTurn setup does not append A reply element into B', stateB.assistants === 1, JSON.stringify(stateB));
ok('switching during runTurn setup does not put Đã dừng into B', !stateB.hasStopped, JSON.stringify(stateB));
ok('switching during runTurn setup keeps B suggestions and clears busy', stateB.hasSuggestionB && !stateB.busy, JSON.stringify(stateB));

await context.close();
server.close();
