import { caretSettled, setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, chats } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const messages = () => panel.evaluate(() => document.querySelectorAll('#thread .message').length);

const deleteWhilePanelWaitsForLock = async (act) => {
  await sw.evaluate(() => new Promise((resolve) => {
    navigator.locks.request('margin:conversations', () => new Promise((release) => {
      self.releaseLock = release;
      resolve();
    }));
  }));
  await act();
  for (let i = 0; i < 50 && !(await sw.evaluate(async () => (await navigator.locks.query()).pending.some((entry) => entry.name === 'margin:conversations'))); i += 1) {
    await panel.waitForTimeout(100);
  }
  await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
  await panel.waitForTimeout(300);
  await sw.evaluate(() => self.releaseLock());
};

await panel.locator('#attach-input').setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('DRAFT-ATTACHMENT-39') });
await panel.waitForSelector('.context-chip.is-file:not(.is-loading)');
await panel.fill('#prompt', 'Question with a file');
await panel.press('#prompt', 'Enter');
await idle();
await panel.waitForSelector('.message.assistant .reply-actions');
const requestsBefore = chats().length;

await panel.hover('.message.user');
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.message.user.editing .inline-input');
await caretSettled(panel);
await panel.fill('.message.user.editing .inline-input', 'Edited question with a file');
await deleteWhilePanelWaitsForLock(() => panel.click('.message.user.editing .inline-send'));
await panel.waitForFunction(() => document.querySelectorAll('.message').length === 0, null, { timeout: 5000 }).catch(() => {});
await panel.waitForTimeout(1500);

ok('an edit of the first message is not sent again after another panel deleted the chat', chats().length === requestsBefore, `${chats().length} requests, ${requestsBefore} before`);
ok('no chat was written back after the other panel deleted it', (await stored()).length === 0, JSON.stringify((await stored()).map((entry) => entry.id)));
ok('the thread is empty after the other panel deleted the chat', (await messages()) === 0);
ok('the edit text stays in the composer', (await panel.textContent('#prompt')).includes('Edited question with a file'));
ok('the attachment stays in the composer', (await panel.$$('#context-chips .context-chip.is-file')).length === 1);

await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length >= 1 && !document.body.classList.contains('busy'), null, { timeout: 15000 });
const retryRequestsBefore = chats().length;
await panel.hover('.message.user');
await deleteWhilePanelWaitsForLock(() => panel.click('.message.user .user-retry'));
await panel.waitForFunction(() => document.querySelectorAll('.message').length === 0, null, { timeout: 5000 }).catch(() => {});
await panel.waitForTimeout(1500);

ok('a Retry of the first message is not sent again after another panel deleted the chat', chats().length === retryRequestsBefore, `${chats().length} requests, ${retryRequestsBefore} before`);
ok('no chat was written back after the other panel deleted it before a Retry', (await stored()).length === 0);
ok('the thread stays empty after that Retry', (await messages()) === 0);

await page.close();
await context.close();
server.close();
