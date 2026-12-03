import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
const TYPED = 'Edit typed while idle';

await panel.fill('#prompt', 'Question to edit');
await panel.press('#prompt', 'Enter');
await idle();
await panel.waitForSelector('.message.assistant .reply-actions');
await panel.hover('.message.user');
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.message.user.editing .inline-input');
await panel.fill('.message.user.editing .inline-input', TYPED);
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForFunction(() => document.querySelectorAll('.message').length === 0, null, { timeout: 5000 });

const composerText = (await panel.textContent('#prompt')).trim();
ok('an inline edit left open when another panel deletes the chat while idle moves to the composer', composerText === TYPED, JSON.stringify(composerText));
ok('the editor is gone with the thread', (await panel.$$('.inline-input')).length === 0);

await page.close();
await context.close();
server.close();
