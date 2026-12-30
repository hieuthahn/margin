import { caretSettled, setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, chats } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

await panel.locator('#attach-input').setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('DRAFT-ATTACHMENT-44') });
await panel.waitForSelector('.context-chip.is-file:not(.is-loading)');
await panel.fill('#prompt', 'Question with a file');
await panel.press('#prompt', 'Enter');
await idle();
await panel.waitForSelector('.message.assistant .reply-actions');
await panel.hover('.message.user');
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.message.user.editing .inline-input');
await caretSettled(panel);
await panel.fill('.message.user.editing .inline-input', 'Edited question with a file');
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForFunction(() => document.querySelectorAll('.message').length === 0, null, { timeout: 5000 });

ok('the restored draft shows its attachment chip in the composer', (await panel.$$('#context-chips .context-chip.is-file')).length === 1);
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length >= 1 && !document.body.classList.contains('busy'), null, { timeout: 15000 });

const content = JSON.stringify(chats().at(-1)?.json.messages.at(-1)?.content ?? '');
ok('the restored draft sends its attachment to the model', content.includes('DRAFT-ATTACHMENT-44'), content.slice(0, 300));
const message = (await stored())[0]?.messages.find((entry) => entry.role === 'user');
ok('the stored message keeps the attachment context', message?.context?.length === 1 && message.context[0].name === 'draft.txt', JSON.stringify(message));

await page.close();
await context.close();
server.close();
