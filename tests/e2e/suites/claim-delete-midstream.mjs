import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'slow' });
const held = () => sw.evaluate(async () => (await navigator.locks.query()).held.map((lock) => lock.name).filter((name) => name.startsWith('margin:claim:')));

await panel.fill('#prompt', 'Question that streams');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy') && (document.querySelector('.message.assistant')?.textContent ?? '').trim().length > 0, null, { timeout: 15000 });
ok('the panel holds the lock of the conversation it is writing', (await held()).length === 1, JSON.stringify(await held()));

await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 25000 });
await panel.waitForTimeout(400);
ok('deleting the conversation mid-stream releases its lock', (await held()).length === 0, JSON.stringify(await held()));

await panel.fill('#prompt', 'Next question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 25000 });
ok('the panel writes a new conversation afterwards and holds only that lock', (await held()).length === 1, JSON.stringify(await held()));

await page.close();
await context.close();
server.close();
