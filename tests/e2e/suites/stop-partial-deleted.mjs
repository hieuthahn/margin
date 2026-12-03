import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

await panel.fill('#prompt', 'Question that streams');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy') && /\bt\d+\b/.test([...(document.querySelector('.message.assistant')?.children ?? [])].filter((child) => !child.classList.contains('reply-pending')).map((child) => child.textContent).join('')), null, { timeout: 15000 });
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.click('#send');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(800);

const shown = await panel.evaluate(() => [...document.querySelectorAll('#thread .message')].map((element) => element.textContent.slice(0, 40)));
ok('Stop after part of a reply on a deleted chat leaves an empty thread', shown.length === 0, JSON.stringify(shown));
const chats = await stored();
ok('Stop does not bring the deleted chat back', chats.length === 0, JSON.stringify(chats.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
