import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const waitIdle = (frame) => frame.waitForFunction(() => !document.body.classList.contains('busy') && document.querySelectorAll('.message.assistant .reply-actions').length >= 2, null, { timeout: 25000 });

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-shared',
  title: 'Shared chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { role: 'user', text: 'Original shared question', sentAt: now - 500 },
    { role: 'assistant', text: 'Original shared reply' },
  ],
}]);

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

// Goal 5: Both panels open the same conversation and take turns writing it
await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-shared"] .history-item');
await panel.waitForSelector('.message.user');

await panel2.click('#toggle-history');
await panel2.click('.history-row[data-id="conv-shared"] .history-item');
await panel2.waitForSelector('.message.user');

const secondPanelLocked = await panel2.evaluate(() => document.getElementById('composer').inert);
ok('the second panel cannot send while another panel writes the conversation', secondPanelLocked);
await panel.fill('#prompt', 'Turn from panel one');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel2.click('#claim-here');
await waitIdle(panel);
await panel2.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 15000 });
await panel2.fill('#prompt', 'Turn from panel two');
await panel2.press('#prompt', 'Enter');
await panel2.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await waitIdle(panel2);
await panel.waitForTimeout(300);

const shared = (await stored()).find((c) => c.id === 'conv-shared');
const userTexts = (shared?.messages ?? []).filter((m) => m.role === 'user').map((m) => m.text);
const assistantCount = (shared?.messages ?? []).filter((m) => m.role === 'assistant').length;
ok('concurrent turns on the same conversation from two panels keep both user messages', userTexts.includes('Original shared question') && userTexts.includes('Turn from panel one') && userTexts.includes('Turn from panel two'), JSON.stringify(userTexts));
ok('concurrent turns on the same conversation keep both assistant replies', assistantCount >= 3, JSON.stringify({ assistantCount, messages: (shared?.messages ?? []).map((m) => `${m.role}:${m.text.slice(0, 20)}`) }));

// Goal 6: Retry after a failed first storage.set still saves a new conversation
await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: 'm-a', models: ['m-a'] })) })));
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.click('#new-chat');

await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let failedOnce = false;
  chrome.storage.local.set = async (items) => {
    if (!failedOnce && items && Object.hasOwn(items, 'conversations')) {
      failedOnce = true;
      throw new Error('transient storage failure');
    }
    return rawSet(items);
  };
});

await panel.fill('#prompt', 'First attempt fails write');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel.waitForTimeout(200);

await panel.fill('#prompt', 'Second attempt succeeds');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 15000 });

const afterRetry = await stored();
const savedRetry = afterRetry.find((c) => c.messages.some((m) => m.text === 'Second attempt succeeds'));
ok('conversation persists on retry after a failed first storage.set', Boolean(savedRetry) && savedRetry.messages.some((m) => m.role === 'assistant'), JSON.stringify(afterRetry.map((c) => c.messages.map((m) => `${m.role}:${m.text.slice(0, 20)}`))));

await page2.close();
await page.close();
await context.close();
server.close();
