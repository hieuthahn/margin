import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });

await panel.fill('#prompt', 'Question in chat A');
await panel.press('#prompt', 'Enter');
await idle();
await panel.hover('.message.user');
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.message.user.editing .inline-input');
await panel.fill('.message.user.editing .inline-input', 'Private draft A');
await panel.click('#new-chat');
await panel.waitForFunction(() => document.querySelectorAll('.message.user').length === 0);

await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  window.releaseConfigRead = null;
  chrome.storage.local.get = async (keys) => {
    if (keys === 'feedbackLessons' && !window.releaseConfigRead) {
      await new Promise((resolve) => { window.releaseConfigRead = resolve; });
    }

    return rawGet(keys);
  };
});
await panel.fill('#prompt', 'Question in chat B');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => typeof window.releaseConfigRead === 'function');
await panel.waitForFunction(() => document.body.classList.contains('busy'));
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.click('#send');
await panel.evaluate(() => window.releaseConfigRead());
await idle();
await panel.waitForTimeout(800);

const composerText = (await panel.textContent('#prompt')).trim();
ok('the draft of an edit left in chat A never lands in the composer of chat B', composerText === '', JSON.stringify(composerText));

await page.close();
await context.close();
server.close();
