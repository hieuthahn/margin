import { setup, ok } from '../harness.mjs';
import { conv, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
await seed(sw, [conv({ title: 'Original' })]);
await panel.evaluate(() => {
  const get = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (key) => {
    const result = await get(key);
    if (key === 'historyGroupBy') await new Promise((resolve) => { globalThis.finishGrouping = resolve; });
    if (key === 'conversations') globalThis.loaded = true;
    return result;
  };
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.conversations) globalThis.updated = true;
  });
});
await panel.click('#toggle-history');
await panel.waitForFunction(() => globalThis.loaded && globalThis.finishGrouping);
await seed(sw, [conv({ title: 'Replacement' })]);
await panel.waitForFunction(() => globalThis.updated);
await panel.evaluate(() => globalThis.finishGrouping());
await panel.waitForSelector('.history-row');
await panel.fill('#history-search', 'Replacement');
await panel.waitForSelector('.history-empty, .history-title mark');
ok('a change during the initial grouping read cannot revive a stale search', await panel.locator('.history-title').allTextContents().then((titles) => titles.join() === 'Replacement'));
await context.close();
server.close();
