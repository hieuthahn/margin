import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const FULL_REPLY = Array.from({ length: 50 }, (_, index) => `t${index}`).join(' ');

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-handoff',
  title: 'Handoff chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'ho-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'ho-a0', role: 'assistant', text: 'First reply' },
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

for (const frame of [panel, panel2]) {
  await frame.click('#toggle-history');
  await frame.click('.history-row[data-id="conv-handoff"] .history-item');
  await frame.waitForSelector('.message.user');
}

await panel.fill('#prompt', 'Running question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel.fill('#prompt', 'Queued question');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.queued');
await panel2.click('#claim-here');

await panel2.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 30000 });
await panel.waitForFunction(() => document.getElementById('composer').inert && !document.body.classList.contains('busy'));

const saved = (await stored()).find((entry) => entry.id === 'conv-handoff');
const shape = saved.messages.map((message) => `${message.role}:${message.role === 'user' ? message.text : message.text.trim() === FULL_REPLY ? 'full' : 'partial'}`);
ok('a message queued behind the running reply is sent and saved before the handoff', JSON.stringify(shape) === JSON.stringify(['user:First question', 'assistant:partial', 'user:Running question', 'assistant:full', 'user:Queued question', 'assistant:full']), JSON.stringify(shape));
const queued = await panel.evaluate(() => document.querySelectorAll('.queued').length);
ok('the old writer shows an empty queue', queued === 0, String(queued));
const texts = await panel2.$$eval('.message.user', (nodes) => nodes.map((node) => node.textContent.trim()));
ok('the new writer shows both turns', texts.some((text) => text.includes('Running question')) && texts.some((text) => text.includes('Queued question')), JSON.stringify(texts));

await page2.close();
await page.close();
await context.close();
server.close();
