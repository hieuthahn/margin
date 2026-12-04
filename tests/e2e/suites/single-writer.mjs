import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const idle = (frame) => frame.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 25000 });
const state = (frame) => frame.evaluate(() => ({
  inert: document.getElementById('composer').inert,
  barShown: Boolean(document.getElementById('readonly-bar')) && !document.getElementById('readonly-bar').hidden,
  enabledControls: [...document.querySelectorAll('.reply-rate, .quick-action, .suggestion, .user-retry, .user-edit, .task-check')].filter((element) => !element.disabled).length,
  texts: [...document.querySelectorAll('.message')].map((element) => element.textContent.trim()),
}));

const now = Date.now() - 5000;
const FULL_REPLY = Array.from({ length: 50 }, (_, index) => `t${index}`).join(' ');
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-sw',
  title: 'Single writer chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'sw-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'sw-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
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

const open = async (frame) => {
  await frame.click('#toggle-history');
  await frame.click('.history-row[data-id="conv-sw"] .history-item');
  await frame.waitForSelector('.message.user');
};
await open(panel);
await open(panel2);

const first = await state(panel);
const second = await state(panel2);
ok('the first panel to open a conversation writes it', !first.inert && !first.barShown && first.enabledControls > 0, JSON.stringify(first));
ok('a second panel shows the same conversation read-only with a Continue here control', second.inert && second.barShown && second.enabledControls === 0, JSON.stringify(second));

await panel2.click('#claim-here');
await panel2.waitForFunction(() => !document.getElementById('composer').inert);
await panel.waitForFunction(() => document.getElementById('composer').inert);
const afterTake = { writer: await state(panel2), reader: await state(panel) };
ok('Continue here makes the second panel the writer and the first one read-only', !afterTake.writer.barShown && afterTake.writer.enabledControls > 0 && afterTake.reader.barShown && afterTake.reader.enabledControls === 0, JSON.stringify(afterTake));

await panel2.fill('#prompt', 'Question from the writer');
await panel2.press('#prompt', 'Enter');
await panel2.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await page.bringToFront();
await panel.click('#claim-here');
await panel.waitForTimeout(600);
const whileStreaming = { reader: await state(panel), label: await panel.textContent('#claim-here'), busy: await panel2.evaluate(() => document.body.classList.contains('busy')) };
ok('a claim waits while the writer is still streaming its reply', whileStreaming.busy && whileStreaming.reader.inert, JSON.stringify(whileStreaming));
await idle(panel2);
await panel.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 10000 });
await panel2.waitForFunction(() => document.getElementById('composer').inert);

const saved = (await stored()).find((entry) => entry.id === 'conv-sw');
const savedReply = saved?.messages.at(-1)?.text ?? '';
ok('the turn that was streaming is saved whole before the claim moves', saved?.messages.at(-1)?.role === 'assistant' && savedReply.trim() === FULL_REPLY, JSON.stringify(saved?.messages.map((message) => `${message.role}:${message.text.slice(0, 20)}`)));
const newWriter = await state(panel);
const oldWriter = await state(panel2);
ok('the new writer shows the saved turn and the old writer shows it read-only', newWriter.texts.some((text) => text.includes('t49')) && oldWriter.texts.some((text) => text.includes('t49')) && oldWriter.enabledControls === 0, JSON.stringify({ newWriter: newWriter.texts.length, oldWriter: oldWriter.texts.length }));

const tick = await panel.$('.task-check');
await tick.click();
await panel.waitForTimeout(400);
const checked = (await stored()).find((entry) => entry.id === 'conv-sw').messages.find((message) => message.id === 'sw-a0');
ok('the writer saves a checkbox tick', checked.text.includes('- [x] alpha'), checked.text);

await panel2.evaluate(() => { document.querySelector('.task-check')?.click(); });
await panel2.waitForTimeout(400);
const afterReaderClick = (await stored()).find((entry) => entry.id === 'conv-sw').messages.find((message) => message.id === 'sw-a0');
ok('a read-only panel cannot change a checkbox', afterReaderClick.text === checked.text, afterReaderClick.text);

await sw.evaluate(async () => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.map((entry) => (entry.id === 'conv-sw' ? { ...entry, rev: (entry.rev ?? 0) + 5, messages: entry.messages.slice(0, 2), updatedAt: 1 } : entry)) });
});
await panel.waitForTimeout(500);
await panel.evaluate(() => { document.querySelector('.reply-like')?.click(); });
await panel.waitForTimeout(500);
const afterStale = (await stored()).find((entry) => entry.id === 'conv-sw');
ok('a stale write is rejected instead of overwriting the newer version', afterStale.messages.length === 2 && !afterStale.messages.some((message) => message.feedback), JSON.stringify(afterStale.messages.map((message) => `${message.role}:${message.feedback ?? ''}`)));

const conflicted = await state(panel);
ok('after a rejected stale write the panel turns read-only', conflicted.inert && conflicted.barShown, JSON.stringify(conflicted));

await panel2.click('#claim-here');
await panel2.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 10000 });
await page2.close();
await panel.click('#claim-here');
await panel.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 3000 }).catch(() => {});
const afterClose = await state(panel);
ok('closing the writer panel releases its claim so another panel can write at once', !afterClose.inert && !afterClose.barShown, JSON.stringify(afterClose));

await page.close();
await context.close();
server.close();
