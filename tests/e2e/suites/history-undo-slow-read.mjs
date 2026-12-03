import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const tombstones = () => sw.evaluate(async () => (await chrome.storage.local.get('conversationTombstones')).conversationTombstones ?? []);
const WINDOW_MS = 8000;
const SLOW_READ_MS = 2500;
const TOLERANCE_MS = 1200;

const victim = conv({ title: 'Slow tombstone read', at: Date.now() - 5000 });
await seed(sw, [victim]);
await openHistory(panel);
await panel.evaluate((delay) => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversationTombstones') {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    return rawGet(keys);
  };
}, SLOW_READ_MS);

await panel.hover(`.history-row[data-id="${victim.id}"]`);
await panel.click(`.history-row[data-id="${victim.id}"] .history-delete`);
await panel.waitForSelector(`.history-undo[data-id="${victim.id}"]`);
const [{ deletedAt }] = await tombstones();
await panel.waitForSelector('.history-undo', { state: 'detached', timeout: 20000 });
const lateBy = Date.now() - (deletedAt + WINDOW_MS);
ok('the Undo row is gone when the stored window ends, however slow the tombstone read was', lateBy <= TOLERANCE_MS, `${lateBy} ms after the window`);

await context.close();
server.close();
