import { setup, ok } from '../harness.mjs';
const { context, page, panel, server, sw } = await setup();
const done = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
await panel.fill('#prompt', 'Xin chào');
await panel.press('#prompt', 'Enter');
await done();
await panel.click('#toggle-history');
await panel.waitForSelector('.history-title');
const title = await panel.textContent('.history-title');
const before = (await stored()).length;

await panel.focus('.history-delete');
await page.keyboard.press('Enter');
await panel.waitForSelector('.history-undo', { timeout: 2000 }).catch(() => {});
await panel.waitForTimeout(150);
const undoRow = await panel.$eval('.history-undo', (row) => ({ role: row.getAttribute('role'), text: row.textContent, focused: document.activeElement?.closest('.history-undo') === row && document.activeElement.tagName === 'BUTTON' })).catch(() => null);
ok('deleting a conversation leaves an undo row that names it', undoRow?.role === 'status' && undoRow.text.includes(title), JSON.stringify(undoRow));
ok('focus moves to the undo button instead of getting lost', undoRow?.focused === true, JSON.stringify(undoRow));
ok('the conversation is gone from storage while undo is offered', (await stored()).length === before - 1);

await page.keyboard.press('Enter');
await panel.waitForTimeout(400);
const restored = await panel.evaluate(() => ({ titles: [...document.querySelectorAll('.history-title')].map((element) => element.textContent), undo: document.querySelectorAll('.history-undo').length, focused: document.activeElement?.classList.contains('history-item') }));
ok('undo puts the conversation back in the list and in storage', restored.titles.includes(title) && restored.undo === 0 && (await stored()).length === before, JSON.stringify(restored));
ok('focus returns to the restored conversation', restored.focused === true, JSON.stringify(restored));

await panel.focus('.history-delete');
await page.keyboard.press('Enter');
await panel.waitForSelector('.history-undo', { timeout: 2000 }).catch(() => {});
await panel.waitForTimeout(9000);
const expired = await panel.evaluate(() => ({ undo: document.querySelectorAll('.history-undo').length, focus: document.activeElement?.id || document.activeElement?.className }));
ok('the undo offer expires and the delete stands', expired.undo === 0 && (await stored()).length === before - 1, JSON.stringify(expired));
ok('focus lands on the search box when the offer expires', expired.focus === 'history-search', JSON.stringify(expired));
await context.close(); server.close();
