import { caretSettled, setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, chats } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
const messages = () => panel.evaluate(() => document.querySelectorAll('#thread .message').length);

await panel.locator('#attach-input').setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('DRAFT-ATTACHMENT-UNDO') });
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

await panel.evaluate(async () => {
  window.snapshot = (await chrome.storage.local.get('conversations')).conversations;
  const rawRequest = navigator.locks.request.bind(navigator.locks);
  window.armed = true;
  navigator.locks.request = async (name, ...rest) => {
    const result = await rawRequest(name, ...rest);
    if (window.armed && name === 'margin:conversations') {
      window.armed = false;
      await chrome.storage.local.set({ conversations: window.snapshot });
    }

    return result;
  };
});
await sw.evaluate(() => new Promise((resolve) => {
  navigator.locks.request('margin:conversations', () => new Promise((release) => {
    self.releaseLock = release;
    resolve();
  }));
}));
await panel.click('.message.user.editing .inline-send');
for (let i = 0; i < 50 && !(await sw.evaluate(async () => (await navigator.locks.query()).pending.some((entry) => entry.name === 'margin:conversations'))); i += 1) {
  await panel.waitForTimeout(100);
}
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForTimeout(300);
await sw.evaluate(() => self.releaseLock());
await panel.waitForTimeout(2000);

ok('an edit of the first message is not sent again when the chat was deleted and then restored', chats().length === requestsBefore, `${chats().length} requests, ${requestsBefore} before`);
ok('the thread is empty after the chat was deleted under the rewind', (await messages()) === 0);
ok('the edit text stays in the composer', (await panel.textContent('#prompt')).includes('Edited question with a file'));
ok('the attachment stays in the composer', (await panel.$$('#context-chips .context-chip.is-file')).length === 1);

await page.close();
await context.close();
server.close();
