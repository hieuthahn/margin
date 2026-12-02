import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const undoCount = () => panel.$$eval('.history-undo', (rows) => rows.length);
const removeRow = async (id) => {
  await panel.hover(`.history-row[data-id="${id}"]`);
  await panel.click(`.history-row[data-id="${id}"] .history-delete`);
  await panel.waitForSelector('.history-undo');
};

const [first, second, third] = [conv({ title: 'First', at: Date.now() - 1000 }), conv({ title: 'Second', at: Date.now() - 2000 }), conv({ title: 'Third', at: Date.now() - 3000 })];
await seed(sw, [first, second, third]);
await openHistory(panel);
await removeRow(first.id);
await panel.hover(`.history-row[data-id="${second.id}"]`);
await panel.click(`.history-row[data-id="${second.id}"] .history-pin`);
await panel.waitForFunction(() => document.querySelector('.history-group-name')?.textContent === 'Đã ghim');
ok('pinning another chat keeps the pending Undo row', await undoCount() === 1);
await panel.click('.history-view-switch button[data-view="site"]');
await panel.waitForSelector('.history-site');
ok('switching to the site view keeps the pending Undo row', await undoCount() === 1);
await panel.click('.history-view-switch button[data-view="time"]');
await panel.waitForSelector('.history-group:not(.history-site)');
await panel.click('.history-undo-button').catch(() => null);
await panel.waitForSelector(`.history-row[data-id="${first.id}"]`, { timeout: 4000 }).catch(() => null);
ok('the kept Undo row still restores the chat', (await stored()).some((entry) => entry.id === first.id) && await undoCount() === 0);

await removeRow(third.id);
await panel.waitForSelector('.history-undo', { state: 'detached', timeout: 12000 }).catch(() => null);
ok('an Undo row ends after its own time and leaves no gap behind', await undoCount() === 0 && (await panel.$$('.history-row')).length === 2);

await context.close(); server.close();
