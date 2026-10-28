import { setup, ok } from '../harness.mjs';

const { context, panel, server, chats } = await setup({ model: 'slow' });
const send = async (text) => { await panel.fill('#prompt', text); await panel.press('#prompt', 'Enter'); };
const userTexts = () => panel.$$eval('.message.user', (messages) => messages.map((message) => [...message.childNodes].filter((node) => !node.classList?.contains('user-actions')).map((node) => node.textContent).join('').trim()));
const steeredNotes = () => panel.$$eval('.message.meta', (notes) => notes.filter((note) => note.textContent.includes('Đã dừng để gửi tin nhắn mới')).length);

await send('Câu một');
await panel.waitForTimeout(400);
await send('Câu hai');
await send('Câu ba');
const nowButtons = await panel.$$eval('.queued .queued-now', (buttons) => buttons.map((button) => ({ text: button.textContent, label: button.getAttribute('aria-label') })));
ok('each queued note offers to send it now', nowButtons.length === 2 && nowButtons.every((button) => button.text === 'Gửi ngay' && button.label.includes('Câu')), JSON.stringify(nowButtons));

await panel.locator('.queued', { hasText: 'Câu ba' }).locator('.queued-now').click();
await panel.waitForFunction(() => [...document.querySelectorAll('.message.meta')].some((note) => note.textContent.includes('Đã dừng để gửi tin nhắn mới')), null, { timeout: 8000 });
ok('sending a note now stops the running reply with its own note', await steeredNotes() === 1 && !(await panel.$$eval('.message.meta', (notes) => notes.some((note) => note.textContent.trim() === 'Đã dừng.'))));
ok('the rest of the queue stays', (await panel.$$eval('.queued .queued-text', (rows) => rows.map((row) => row.textContent))).join() === 'Câu hai');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length >= 2 && document.getElementById('queue').hidden && !document.body.classList.contains('busy'), null, { timeout: 40000 });
ok('the chosen note goes next and the queue drains after it', (await userTexts()).join('|') === 'Câu một|Câu ba|Câu hai', (await userTexts()).join('|'));

await send('Câu bốn');
await panel.waitForTimeout(400);
await panel.fill('#prompt', 'Câu năm');
const hint = await panel.evaluate(() => {
  const element = document.getElementById('steer-hint');
  const prompt = document.querySelector('#prompt [contenteditable], #prompt');

  return { visible: element && getComputedStyle(element).display !== 'none', text: element?.textContent ?? '', described: (prompt?.getAttribute('aria-describedby') ?? '').includes('steer-hint') };
});
ok('while a reply runs, a draft shows the shortcut hint', hint.visible && /↵/.test(hint.text), JSON.stringify(hint));
ok('the prompt is described by the shortcut hint', hint.described, JSON.stringify(hint));
const before = chats().length;
await panel.press('#prompt', 'ControlOrMeta+Enter');
await panel.waitForFunction((count) => [...document.querySelectorAll('.message.meta')].filter((note) => note.textContent.includes('Đã dừng để gửi tin nhắn mới')).length === count, 2, { timeout: 8000 });
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 30000 });
ok('the shortcut stops the reply and sends the draft right away', (await userTexts()).slice(-2).join('|') === 'Câu bốn|Câu năm', (await userTexts()).join('|'));
ok('the shortcut sent exactly one new request', chats().length === before + 1, `${chats().length - before}`);
ok('the prompt drops the hint description when nothing runs', !(await panel.evaluate(() => document.querySelector('#prompt [aria-describedby], #prompt[aria-describedby]'))));
ok('the hint hides when nothing runs', await panel.evaluate(() => getComputedStyle(document.getElementById('steer-hint')).display === 'none'));

let failNext = 1;
await context.route('**/chat/completions', (route) => (failNext-- > 0 ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'bad once' } }) }) : route.continue()));
await send('Câu sáu');
await panel.waitForSelector('.error-retry', { timeout: 10000 });
await panel.click('.error-retry');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 5000 });
await panel.waitForTimeout(400);
await send('Câu bảy');
await panel.locator('.queued', { hasText: 'Câu bảy' }).locator('.queued-now').click();
await panel.waitForFunction(() => !document.body.classList.contains('busy') && document.getElementById('queue').hidden && [...document.querySelectorAll('.message.user')].at(-1)?.textContent.includes('Câu bảy'), null, { timeout: 30000 });
ok('sending now during a retried reply still sends the note', (await userTexts()).at(-1) === 'Câu bảy', (await userTexts()).join('|'));

await context.close();
server.close();
