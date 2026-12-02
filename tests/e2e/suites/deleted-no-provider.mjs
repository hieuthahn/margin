import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup({ model: 'm-a' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-del',
  title: 'Soon deleted',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { role: 'user', text: 'Original deleted question', sentAt: now - 500 },
    { role: 'assistant', text: 'Original deleted reply' },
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

await panel2.click('#toggle-history');
await panel2.click('.history-row[data-id="conv-del"] .history-item');
await panel2.waitForSelector('.message.user');

await panel2.evaluate(() => {
  const rawExec = chrome.scripting.executeScript.bind(chrome.scripting);
  chrome.scripting.executeScript = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return rawExec(...args);
  };
});

const before = chats().length;
await panel2.fill('#prompt', 'Should never call provider');
await panel2.press('#prompt', 'Enter');
await panel2.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });

await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));

await panel2.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel2.waitForTimeout(400);

const sent = chats().slice(before).map((e) => JSON.stringify(e.json));
const saved = await stored();
ok('rejected save for deleted conversation never calls the provider', sent.length === 0, JSON.stringify({ sentCount: sent.length }));
ok('deleted conversation stays absent from storage', !saved.some((c) => c.id === 'conv-del'), JSON.stringify(saved.map((c) => c.id)));

await page2.close();
await page.close();
await context.close();
server.close();
