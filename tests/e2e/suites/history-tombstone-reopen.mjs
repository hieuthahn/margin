import { setup, ok, reloadPanel } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const tombstones = () => sw.evaluate(async () => (await chrome.storage.local.get('conversationTombstones')).conversationTombstones ?? []);
const victim = conv({ title: 'Deleted before reopen', at: Date.now() - 1000 });
await seed(sw, [victim, conv({ title: 'Bystander', at: Date.now() - 2000 })]);
await openHistory(panel);
await panel.hover(`.history-row[data-id="${victim.id}"]`);
await panel.click(`.history-row[data-id="${victim.id}"] .history-delete`);
await panel.waitForSelector('.history-undo');
const deletedAt = Date.now();
await panel.waitForTimeout(2000);
await reloadPanel(sw, panel);
await panel.waitForSelector('.preset');
ok('the tombstone is still live when the panel reopens inside the Undo window', (await tombstones()).length === 1);
await panel.waitForTimeout(Math.max(0, deletedAt + 9000 - Date.now()));
ok('a tombstone that was live when the panel reopened is pruned once it expires, with the panel idle', (await tombstones()).length === 0, JSON.stringify((await tombstones()).map((entry) => entry.id)));
await context.close(); server.close();
