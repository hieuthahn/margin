import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const tombstones = () => sw.evaluate(async () => (await chrome.storage.local.get('conversationTombstones')).conversationTombstones ?? []);
const LATE_READ_MS = 9000;

const victim = conv({ title: 'Late tombstone read', at: Date.now() - 5000 });
await seed(sw, [victim]);
await openHistory(panel);
await panel.evaluate((delay) => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  let held = false;
  chrome.storage.local.get = async (keys) => {
    const result = await rawGet(keys);
    if (keys === 'conversationTombstones' && !held && result.conversationTombstones?.length > 0) {
      held = true;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    return result;
  };
}, LATE_READ_MS);

await panel.hover(`.history-row[data-id="${victim.id}"]`);
await panel.click(`.history-row[data-id="${victim.id}"] .history-delete`);
await panel.waitForTimeout(LATE_READ_MS + 2500);
ok('no Undo row shows after a tombstone read that outlasted the window', (await panel.$$('.history-undo')).length === 0);
const left = await tombstones();
ok('the deleted chat is pruned from storage once the window ended, though the Undo row never showed', left.length === 0, JSON.stringify(left.map((entry) => entry.id)));

await context.close();
server.close();
