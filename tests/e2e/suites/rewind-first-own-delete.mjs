import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
const users = () => panel.evaluate(() => [...document.querySelectorAll('#thread .message.user')].map((element) => element.textContent.replace(/\d+:\d+.*$/, '').trim()));
const holdNextWrite = () => panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  window.releaseWrite = null;
  window.sawDelete = false;
  const onChange = (changes) => {
    if (changes.conversations && !(changes.conversations.newValue ?? []).length) {
      window.sawDelete = true;
      chrome.storage.onChanged.removeListener(onChange);
    }
  };
  chrome.storage.onChanged.addListener(onChange);
  chrome.storage.local.set = async (items) => {
    const result = await rawSet(items);
    if (items && Object.hasOwn(items, 'conversations') && !window.releaseWrite) {
      await new Promise((resolve) => { window.releaseWrite = resolve; });
      chrome.storage.local.set = rawSet;
    }

    return result;
  };
});

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-own-delete',
  title: 'Rewind the first message',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  rev: 1,
  messages: [{ id: 'od-u0', role: 'user', text: 'First question', sentAt: now - 500 }],
}]);
await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-own-delete"] .history-item');
await panel.waitForSelector('.message.user');

await holdNextWrite();
await panel.hover('.message.user');
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.message.user.editing .inline-input');
await panel.fill('.message.user.editing .inline-input', 'Edited first question');
await panel.click('.message.user.editing .inline-send');
await panel.waitForFunction(() => typeof window.releaseWrite === 'function' && window.sawDelete);
await panel.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 0); }));
await panel.evaluate(() => window.releaseWrite());
await idle();
await panel.waitForTimeout(1500);
const afterEdit = await users();
ok('an edit of the first message is sent again after the panel deleted its own chat', afterEdit.length === 1 && afterEdit[0] === 'Edited first question', JSON.stringify(afterEdit));
ok('the edit text is not left in the composer', (await panel.textContent('#prompt')).trim() === '');

await holdNextWrite();
await panel.hover('.message.user');
await panel.click('.message.user .user-retry');
await panel.waitForFunction(() => typeof window.releaseWrite === 'function' && window.sawDelete);
await panel.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 0); }));
await panel.evaluate(() => window.releaseWrite());
await idle();
await panel.waitForTimeout(1500);
const afterRetry = await users();
ok('a Retry of the first message resends after the panel deleted its own chat', afterRetry.length === 1 && afterRetry[0] === 'Edited first question', JSON.stringify(afterRetry));

await page.close();
await context.close();
server.close();
