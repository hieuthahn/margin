import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, page, panel, server } = await setup();
const tombstones = () => sw.evaluate(async () => (await chrome.storage.local.get('conversationTombstones')).conversationTombstones ?? []);

const victim = conv({ title: 'Closed panel delete', at: Date.now() - 5000 });
await seed(sw, [victim]);
await openHistory(panel);
await panel.hover(`.history-row[data-id="${victim.id}"]`);
await panel.click(`.history-row[data-id="${victim.id}"] .history-delete`);
await panel.waitForSelector('.history-undo');
ok('the delete recorded a tombstone', (await tombstones()).length === 1);

await page.evaluate(() => document.getElementById('crest').remove());
await new Promise((resolve) => setTimeout(resolve, 9500));
const left = await tombstones();
ok('the deleted chat is gone from storage after the window though the panel closed', left.length === 0, JSON.stringify(left.map((entry) => entry.id)));

await context.close();
server.close();
