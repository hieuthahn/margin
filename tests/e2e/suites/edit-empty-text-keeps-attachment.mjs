import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });

await panel.locator('#attach-input').setInputFiles({ name: 'keep.txt', mimeType: 'text/plain', buffer: Buffer.from('KEEP-ATTACHMENT-44') });
await panel.waitForSelector('.context-chip.is-file:not(.is-loading)');
await panel.fill('#prompt', 'Question with a file');
await panel.press('#prompt', 'Enter');
await idle();
await panel.waitForSelector('.message.assistant .reply-actions');
await panel.hover('.message.user');
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.message.user.editing .inline-input');
await panel.press('.message.user.editing .inline-input', 'ControlOrMeta+A');
await panel.press('.message.user.editing .inline-input', 'Backspace');
ok('the edited text is cleared', await panel.textContent('.message.user.editing .inline-input') === '');
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForFunction(() => document.querySelectorAll('.message').length === 0, null, { timeout: 5000 });

const chips = await panel.$$('#context-chips .context-chip.is-file');
ok('the attachment of an edit with cleared text moves to the composer', chips.length === 1, String(chips.length));

await page.close();
await context.close();
server.close();
