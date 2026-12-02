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

const siteRows = Array.from({ length: 5 }, (_, index) => conv({ title: `Same site ${index}`, url: 'https://example.com/page', at: Date.now() - (index + 1) * 1000 }));
await seed(sw, [...siteRows, conv({ title: 'Other site', url: 'https://other.test/page', at: Date.now() - 60000 })]);
await panel.click('#toggle-history');
await openHistory(panel);
await panel.click('.history-view-switch button[data-view="site"]');
await panel.waitForSelector('.history-site');
for (const row of siteRows.slice(0, 3)) {
  await removeRow(row.id);
}
await panel.waitForSelector('.history-undo', { state: 'detached', timeout: 14000 }).catch(() => null);
const heading = await panel.$eval('.history-site', (element) => element.textContent).catch(() => '');
ok('deleting the previewed rows of a site group keeps the group while it has chats', /example\.com/.test(heading) && (await panel.$$('.history-row')).length === 3 && /2$/.test(heading), heading);
const farRows = Array.from({ length: 6 }, (_, index) => conv({ title: `Far ${index}`, url: 'https://far.test/page', at: Date.now() - (index + 1) * 1000 }));
await seed(sw, farRows);
await panel.click('#toggle-history');
await openHistory(panel);
await panel.click('.history-view-switch button[data-view="time"]');
await panel.waitForSelector('.history-group:not(.history-site)');
await removeRow(farRows[4].id);
await panel.click('.history-view-switch button[data-view="site"]');
await panel.waitForSelector('.history-site');
ok('a pending Undo row outside the first 3 rows of a site group stays visible after switching views', await undoCount() === 1);
const moreLabel = await panel.$eval('.history-more', (button) => button.textContent).catch(() => '');
ok('the show-more count leaves out the Undo row already shown', /2/.test(moreLabel), moreLabel);
await context.close(); server.close();
