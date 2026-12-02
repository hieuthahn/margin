import { setup, ok, reloadPanel } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const tombstones = () => sw.evaluate(async () => (await chrome.storage.local.get('conversationTombstones')).conversationTombstones ?? []);
const victim = conv({ title: 'Deleted for good', at: Date.now() - 1000 });
await seed(sw, [victim, conv({ title: 'Bystander', at: Date.now() - 2000 })]);
await openHistory(panel);
await panel.hover(`.history-row[data-id="${victim.id}"]`);
await panel.click(`.history-row[data-id="${victim.id}"] .history-delete`);
await panel.waitForSelector('.history-undo');
ok('a delete records a tombstone that holds the chat', (await tombstones()).length === 1);
await panel.waitForSelector('.history-undo', { state: 'detached', timeout: 12000 });
await panel.waitForTimeout(300);
ok('the tombstone is gone once its Undo row expires, without any later write', (await tombstones()).length === 0, JSON.stringify((await tombstones()).map((entry) => entry.id)));

const stale = conv({ title: 'Left behind', at: Date.now() - 3000 });
await sw.evaluate((entry) => chrome.storage.local.set({ conversationTombstones: [{ id: entry.id, token: 'old-token', deletedAt: Date.now() - 60000, conversation: entry }] }), stale);
ok('the seeded expired tombstone is present before the panel starts', (await tombstones()).length === 1);
await reloadPanel(sw, panel);
await panel.waitForSelector('.preset');
await panel.waitForTimeout(500);
ok('an expired tombstone left by a closed panel is removed when the panel starts', (await tombstones()).length === 0, JSON.stringify((await tombstones()).map((entry) => entry.id)));
await context.close(); server.close();
