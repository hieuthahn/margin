import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const NOTE = 'too long and off topic';

await panel.fill('#prompt', 'Question to rate');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.click('.reply-dislike');
await panel.fill('.feedback-note', NOTE);
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForFunction(() => document.querySelectorAll('.message').length === 0, null, { timeout: 5000 });

const composerText = (await panel.textContent('#prompt')).trim();
ok('a feedback note typed when the chat is deleted moves to the composer', composerText === NOTE, JSON.stringify(composerText));
ok('the feedback form leaves with the thread', (await panel.$$('.feedback-form')).length === 0);

await page.close();
await context.close();
server.close();
