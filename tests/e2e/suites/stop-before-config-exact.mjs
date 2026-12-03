import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const storedTexts = () => sw.evaluate(async () => ((await chrome.storage.local.get('conversations')).conversations ?? []).flatMap((entry) => entry.messages.filter((message) => message.role === 'user').map((message) => message.text)));
const shownTexts = () => panel.evaluate(() => [...document.querySelectorAll('.message.user')].map((node) => node.firstChild?.textContent ?? ''));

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

await panel.fill('#prompt', 'Old question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => typeof window.releaseConfigRead === 'function');
await panel.waitForFunction(() => document.body.classList.contains('busy'));
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.click('#send');
await panel.evaluate(() => window.releaseConfigRead());
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel.waitForTimeout(400);

await panel.fill('#prompt', 'New question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.user').length >= 1);
await panel.waitForTimeout(2500);

ok('storage holds exactly the new question', JSON.stringify(await storedTexts()) === JSON.stringify(['New question']), JSON.stringify(await storedTexts()));
ok('the screen shows exactly the new question', JSON.stringify(await shownTexts()) === JSON.stringify(['New question']), JSON.stringify(await shownTexts()));

await page.close();
await context.close();
server.close();
