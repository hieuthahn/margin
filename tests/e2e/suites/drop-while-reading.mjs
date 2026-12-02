import { setup, ok } from '../harness.mjs';

const { context, panel, server, chats } = await setup();
const waitReplies = (count) => panel.waitForFunction((wanted) => document.querySelectorAll('.message.assistant .reply-actions').length >= wanted && !document.body.classList.contains('busy'), count, { timeout: 20000 });

await panel.evaluate(() => {
  const rawText = Blob.prototype.text;
  Blob.prototype.text = async function delayedText () {
    const value = await rawText.call(this);
    await new Promise((resolve) => setTimeout(resolve, 400));
    return value;
  };
});

const before1 = chats().length;
await panel.locator('#attach-input').setInputFiles({
  name: 'slow.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('SLOW-FILE-BODY-42'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Explain this file');
await panel.press('#prompt', 'Enter');
await waitReplies(1);

const req1 = JSON.stringify(chats().slice(before1).at(-1)?.json.messages.at(-1)?.content ?? '');
ok('sending with text while file is still reading waits and includes file text', req1.includes('SLOW-FILE-BODY-42') && req1.includes('slow.txt'), req1.slice(0, 300));
ok('sent message shows the file chip and composer clears', (await panel.$eval('.message.user', (el) => el.textContent.includes('slow.txt'))) && (await panel.$$('.context-chip.is-file')).length === 0);

await panel.click('#new-chat');
const before2 = chats().length;
await panel.locator('#attach-input').setInputFiles({
  name: 'only.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('ONLY-FILE-BODY-99'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.focus('#prompt');
await panel.press('#prompt', 'Enter');
await waitReplies(1).catch(() => {});

const sent2 = chats().slice(before2);
const req2 = JSON.stringify(sent2.at(-1)?.json.messages.at(-1)?.content ?? '');
ok('pressing Enter with only a loading file waits and sends the file', sent2.length === 1 && req2.includes('ONLY-FILE-BODY-99') && req2.includes('only.txt'), JSON.stringify({ count: sent2.length, req2: req2.slice(0, 200) }));

await panel.click('#new-chat');
const before3 = chats().length;
await panel.locator('#attach-input').setInputFiles({
  name: 'first.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('FIRST-BATCH-77'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'First message');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(50);
await panel.fill('#prompt', 'Second message');
await panel.press('#prompt', 'Enter');
await waitReplies(2).catch(() => {});

const sent3 = chats().slice(before3).map((entry) => JSON.stringify(entry.json.messages.at(-1)?.content ?? ''));
ok('second submit during wait preserves order and keeps file on first message', sent3.length === 2 && sent3[0].includes('First message') && sent3[0].includes('FIRST-BATCH-77') && sent3[1].includes('Second message'), JSON.stringify(sent3.map((s) => s.slice(0, 120))));

await context.close();
server.close();
