import { setup, ok } from '../harness.mjs';

const { context, panel, server, chats } = await setup({ model: 'slow' });
const waitReplies = (count) => panel.waitForFunction((wanted) => document.querySelectorAll('.message.assistant .reply-actions').length >= wanted && !document.body.classList.contains('busy'), count, { timeout: 30000 });

await panel.fill('#prompt', 'First streaming message');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });

await panel.locator('#attach-input').setInputFiles({
  name: 'reedit.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('REEDIT-ATTACHMENT-55'),
});
await panel.waitForSelector('.context-chip.is-file:not(.is-loading)');

await panel.fill('#prompt', 'Queued with file');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.queued .queued-edit');

await panel.click('.queued .queued-edit');
await panel.waitForSelector('.context-chip.is-file:not(.is-loading)');
await panel.press('#prompt', 'Enter');

await waitReplies(2);

const secondContent = JSON.stringify(chats().at(-1)?.json.messages.at(-1)?.content ?? '');
ok('re-submitting a queued message after edit still sends its attachment', secondContent.includes('REEDIT-ATTACHMENT-55') && secondContent.includes('reedit.txt'), secondContent.slice(0, 300));
ok('composer clears the re-submitted attachment chip', (await panel.$$('#context-chips .context-chip.is-file')).length === 0);

await context.close();
server.close();
