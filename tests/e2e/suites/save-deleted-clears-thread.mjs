import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

await panel.fill('#prompt', 'First question');
await panel.press('#prompt', 'Enter');
await idle();
await panel.waitForSelector('.message.assistant .reply-actions');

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
await panel.fill('#prompt', 'Second question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => typeof window.releaseConfigRead === 'function');
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.evaluate(() => window.releaseConfigRead());
await idle();
await panel.waitForTimeout(800);

const shown = await panel.evaluate(() => [...document.querySelectorAll('#thread .message')].map((element) => element.textContent.slice(0, 40)));
ok('a save refused because its chat was deleted leaves no old messages on screen', shown.length === 0, JSON.stringify(shown));

await panel.fill('#prompt', 'Third question');
await panel.press('#prompt', 'Enter');
await idle();
await panel.waitForSelector('.message.assistant .reply-actions');
const users = await panel.evaluate(() => [...document.querySelectorAll('#thread .message.user')].map((element) => element.textContent.slice(0, 40)));
ok('the next question starts a clean thread', users.length === 1 && users[0].includes('Third question'), JSON.stringify(users));
const chats = await stored();
ok('storage holds only the new chat', chats.length === 1 && chats[0].messages.filter((message) => message.role === 'user').length === 1, JSON.stringify(chats.map((entry) => entry.messages.map((message) => message.text.slice(0, 20)))));

await page.close();
await context.close();
server.close();
