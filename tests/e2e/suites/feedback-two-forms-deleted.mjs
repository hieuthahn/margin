import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
const NOTE = 'note typed in the second form';

for (const [index, question] of ['First question', 'Second question'].entries()) {
  await panel.fill('#prompt', question);
  await panel.press('#prompt', 'Enter');
  await idle();
  await panel.waitForFunction((wanted) => document.querySelectorAll('.message.assistant .reply-actions').length >= wanted, index + 1);
}
const dislikes = await panel.$$('.reply-dislike');
await dislikes[0].click();
await dislikes[1].click();
await panel.waitForFunction(() => document.querySelectorAll('.feedback-form').length === 2);
await panel.locator('.feedback-form .feedback-note').nth(1).fill(NOTE);
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForFunction(() => document.querySelectorAll('.message').length === 0, null, { timeout: 5000 });

const composerText = (await panel.textContent('#prompt')).trim();
ok('a note typed in the second of two open feedback forms is kept in the composer', composerText === NOTE, JSON.stringify(composerText));

await page.close();
await context.close();
server.close();
