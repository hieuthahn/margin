import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-wait',
  title: 'Waiting chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'wt-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'wt-a0', role: 'assistant', text: 'First reply' },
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

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-wait"] .history-item');
await panel.waitForSelector('.message.user');

await panel2.click('#toggle-history');
await panel2.evaluate(async () => {
  document.querySelector('.history-row[data-id="conv-wait"] .history-item').click();
  await new Promise((resolve) => setTimeout(resolve, 60));
  document.getElementById('new-chat').click();
});
await panel2.waitForTimeout(1200);
const empty = await panel2.evaluate(() => ({
  inert: document.getElementById('composer').inert,
  bar: !document.getElementById('readonly-bar').hidden,
  messages: document.querySelectorAll('.message').length,
}));
ok('a new chat opened while a claim was pending stays writable', !empty.inert && !empty.bar && empty.messages === 0, JSON.stringify(empty));

await panel2.fill('#prompt', 'Fresh question');
await panel2.press('#prompt', 'Enter');
await panel2.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 15000 });
const saved = await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations.find((entry) => entry.messages.some((message) => message.text === 'Fresh question')));
ok('the new chat saves its first turn', saved?.id !== 'conv-wait' && saved?.messages.at(-1)?.role === 'assistant', JSON.stringify(saved?.messages.map((message) => message.role)));

const locks = await sw.evaluate(async () => (await navigator.locks.query()).held.map((lock) => lock.name));
ok('the abandoned conversation lock is not held by the second panel', locks.filter((name) => name === 'margin:claim:conv-wait').length === 1, JSON.stringify(locks));

await page2.close();
await page.close();
await context.close();
server.close();
