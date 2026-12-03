import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port, chats } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const draftOf = (frame) => frame.evaluate(() => document.getElementById('prompt').editor.getMarkdown());

await panel.fill('#prompt', 'Question that streams');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy') && (document.querySelector('.message.assistant')?.textContent ?? '').trim().length > 0, null, { timeout: 15000 });
let conversation;
for (let tries = 0; tries < 40 && !conversation; tries += 1) {
  conversation = (await stored()).find((entry) => entry.messages.some((message) => message.text === 'Question that streams'));
  await panel.waitForTimeout(100);
}
ok('the streaming chat is stored', Boolean(conversation));

const queued = 'Queued follow-up for the deleted chat';
await panel.locator('#attach-input').setInputFiles({ name: 'queued.txt', mimeType: 'text/plain', buffer: Buffer.from('QUEUED-ATTACHMENT-31') });
await panel.waitForSelector('.context-chip.is-file:not(.is-loading)');
await panel.fill('#prompt', queued);
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.queued');
ok('the follow-up waits in the queue with its file', (await panel.$$('.context-chip.is-file')).length === 0);

const other = await context.newPage();
await other.goto(`http://localhost:${port}/page`);
await other.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw, 2));
const panel2 = await (await other.waitForSelector('#crest')).contentFrame();
await panel2.waitForSelector('.preset');
await panel2.click('#toggle-history');
await panel2.click(`.history-row[data-id="${conversation.id}"] .history-delete`);
await panel2.waitForFunction((id) => !document.querySelector(`.history-row[data-id="${id}"]`), conversation.id);

await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 25000 });
await panel.waitForTimeout(1500);

const sentQueued = chats().filter((entry) => JSON.stringify(entry.json).includes(queued));
ok('the queued follow-up is never sent into another chat', sentQueued.length === 0, String(sentQueued.length));
ok('the queued follow-up is never stored', !(await stored()).some((entry) => JSON.stringify(entry).includes(queued)), JSON.stringify((await stored()).map((entry) => entry.messages.map((message) => message.text))));
ok('the queue is empty', (await panel.$$('.queued')).length === 0);
const draft = await draftOf(panel);
ok('the composer holds the queued text', draft.includes(queued), JSON.stringify(draft));
ok('the queued file is back in the composer', (await panel.$$('.context-chip.is-file')).length === 1);

await other.close();
await page.close();
await context.close();
server.close();
