import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const NAME = 'margin:claim:conv-self';

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-self',
  title: 'Self chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'sf-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'sf-a0', role: 'assistant', text: 'First reply' },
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

const reopen = async (frame) => {
  await frame.click('#toggle-history');
  await frame.click('.history-row[data-id="conv-self"] .history-item');
  await frame.waitForSelector('.message.user');
};
await reopen(panel);
await reopen(panel2);

await panel.fill('#prompt', 'Running question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });

await panel2.click('#claim-here');
await panel2.waitForTimeout(300);
await panel2.click('#new-chat');
await reopen(panel2);
await panel2.waitForFunction(() => !document.getElementById('claim-here').disabled && document.body.classList.contains('read-only'), null, { timeout: 10000 });
await panel2.click('#claim-here');

await panel2.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 30000 });
await panel.waitForFunction(() => document.getElementById('composer').inert && !document.body.classList.contains('busy'), null, { timeout: 30000 });
await page.waitForTimeout(1500);

const locks = await sw.evaluate(async (name) => {
  const { held, pending } = await navigator.locks.query();
  return { held: held.filter((lock) => lock.name === name).length, pending: pending.filter((lock) => lock.name === name).length };
}, NAME);
ok('one panel holds the conversation lock and none waits on it', locks.held === 1 && locks.pending === 0, JSON.stringify(locks));

const writer = await panel2.evaluate(() => ({ inert: document.getElementById('composer').inert, bar: !document.getElementById('readonly-bar').hidden }));
ok('the panel that asked twice writes the conversation', !writer.inert && !writer.bar, JSON.stringify(writer));

await page2.close();
await page.close();
await context.close();
server.close();
