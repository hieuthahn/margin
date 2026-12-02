import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'slow' });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });

const pinned = Array.from({ length: 299 }, (_, index) => conv({ title: `Pinned ${index}`, at: Date.now() - (index + 10) * 60000, pinned: true }));
const chat = conv({ title: 'Open chat', at: Date.now() - 5000 });
await seed(sw, [...pinned, chat]);
await openHistory(panel);
await panel.click(`.history-row[data-id="${chat.id}"] .history-item`);
await panel.waitForSelector('.message.user');

await panel.fill('#prompt', 'First question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('#thread .message.assistant:last-of-type')?.textContent.includes('t3'), null, { timeout: 10000 });
await sw.evaluate(async (extra) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: [extra, ...conversations] });
}, conv({ title: 'Pinned meanwhile', at: Date.now() - 1000, pinned: true }));
await idle();
await panel.waitForSelector('.message.error', { timeout: 10000 });

await panel.evaluate(() => {
  const rawExec = chrome.scripting.executeScript.bind(chrome.scripting);
  chrome.scripting.executeScript = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return rawExec(...args);
  };
});
await panel.fill('#prompt', 'Second question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await sw.evaluate(async (id) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.filter((entry) => entry.id !== id) });
}, chat.id);
await idle();
await panel.waitForTimeout(400);
const messages = await panel.$$eval('#thread .message', (nodes) => nodes.length);
ok('a full-storage refusal from an earlier reply does not stop a later refused send from resetting the thread', messages === 0, `${messages} messages left`);
await page.close();
await context.close(); server.close();
