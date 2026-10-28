import { setup, ok } from '../harness.mjs';

const { context, panel, server } = await setup({ model: 'slow' });
await panel.fill('#prompt', 'Viết dài một chút');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .stream-tail', { timeout: 10000 });
await panel.waitForTimeout(300);
const streaming = await panel.evaluate(() => {
  const tail = document.querySelector('.message.assistant .stream-tail');

  return { busy: tail.parentElement.getAttribute('aria-busy'), dots: document.querySelectorAll('.stream-caret').length };
});
ok('the answer is marked busy while it streams', streaming.busy === 'true', JSON.stringify(streaming));
ok('no dot chases the text while it streams', streaming.dots === 0, JSON.stringify(streaming));
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 30000 });
const finished = await panel.evaluate(() => ({ busy: document.querySelector('.message.assistant [aria-busy]')?.getAttribute('aria-busy') ?? null, carets: document.querySelectorAll('.stream-caret').length }));
ok('the finished answer is no longer busy', finished.busy === null, JSON.stringify(finished));

await panel.click('.reply-dislike');
const reasons = await panel.$$eval('.feedback-reason', (chips) => chips.map((chip) => chip.textContent));
ok('a thumbs down offers reasons to pick', reasons.join('|') === 'Sai thông tin|Dài quá|Chưa đúng ý|Thiếu chi tiết', reasons.join('|'));
await panel.click('.feedback-reason:has-text("Dài quá")');
ok('picking a reason writes it into the note and marks the chip', await panel.inputValue('.feedback-note') === 'Dài quá' && await panel.getAttribute('.feedback-reason:has-text("Dài quá")', 'aria-pressed') === 'true');
await panel.click('.feedback-reason:has-text("Thiếu chi tiết")');
ok('a second reason joins the first', await panel.inputValue('.feedback-note') === 'Dài quá, Thiếu chi tiết');
await panel.click('.feedback-reason:has-text("Dài quá")');
ok('picking a reason again takes it back out', await panel.inputValue('.feedback-note') === 'Thiếu chi tiết' && await panel.getAttribute('.feedback-reason:has-text("Dài quá")', 'aria-pressed') === 'false');
ok('the note field keeps focus for typing more', await panel.evaluate(() => document.activeElement?.classList.contains('feedback-note')));
await panel.press('.feedback-note', 'Escape');
await panel.click('.reply-like');
ok('a thumbs up asks without reasons', (await panel.$$('.feedback-reason')).length === 0);

await context.close();
server.close();
