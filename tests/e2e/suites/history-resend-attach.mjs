import { caretSettled, setup, ok, reloadPanel } from '../harness.mjs';

const { context, sw, panel, server, chats, lastUser } = await setup();
const waitDone = () => panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });

await panel.locator('#attach-input').setInputFiles({
  name: 'brief.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('ALPHA-BRIEF-CONTENT-9876\nLine two of the client brief.'),
});
await panel.waitForSelector('.context-chip.is-file:not(.is-loading)');

await panel.fill('#prompt', 'Read the attached brief');
await panel.press('#prompt', 'Enter');
await waitDone();
ok('initial send includes attached file text', lastUser().includes('ALPHA-BRIEF-CONTENT-9876'), lastUser().slice(0, 300));

await reloadPanel(sw, panel);
await panel.waitForSelector('.preset');
await panel.click('#toggle-history');
await panel.waitForSelector('.history-item');
await panel.click('.history-item');
await panel.waitForSelector('.message.user .user-retry');

const beforeRetry = chats().length;
await panel.click('.message.user .user-retry');
await panel.waitForFunction((count) => count > 0, 1);
await panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
const retryUser = JSON.stringify(chats().slice(beforeRetry).at(-1)?.json.messages.at(-1)?.content ?? '');
ok('resending from history sends the stored attachment text', retryUser.includes('ALPHA-BRIEF-CONTENT-9876') && retryUser.includes('brief.txt'), retryUser.slice(0, 300));
ok('resent message keeps its attachment chip in the thread', await panel.$eval('.message.user', (el) => el.textContent.includes('brief.txt')));

await reloadPanel(sw, panel);
await panel.waitForSelector('.preset');
await panel.click('#toggle-history');
await panel.waitForSelector('.history-item');
await panel.click('.history-item');
await panel.waitForSelector('.message.user .user-edit');

const beforeEdit = chats().length;
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.inline-input');
await caretSettled(panel);
await panel.fill('.inline-input', 'Read brief after edit');
await panel.click('.inline-send');
await waitDone();
const editUser = JSON.stringify(chats().slice(beforeEdit).at(-1)?.json.messages.at(-1)?.content ?? '');
ok('editing and resending from history also sends the stored attachment text', editUser.includes('ALPHA-BRIEF-CONTENT-9876') && editUser.includes('Read brief after edit'), editUser.slice(0, 300));

await context.close();
server.close();
