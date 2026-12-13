import { setup, ok, ext, showPane } from '../harness.mjs';

const { context, sw, server } = await setup();
const page = await context.newPage();
await page.goto(`chrome-extension://${ext}/options.html#providers`);
await showPane(page, 'providers');
await page.waitForSelector('.provider[data-id="ds"]');
const tasks = { chat: { ds: { model: 'second-chat' } } };
await sw.evaluate((taskModels) => chrome.storage.local.set({ taskModels }), tasks);
await page.evaluate(() => {
  document.getElementById('showTips').click();
  document.getElementById('options').requestSubmit();
});
await page.waitForFunction(() => document.querySelector('.save').disabled || document.getElementById('status').classList.contains('is-error'));
const saved = await sw.evaluate(() => chrome.storage.local.get(['taskModels', 'toolTipsHidden']));
ok('saving unrelated settings preserves a newer chat model from another window', saved.taskModels?.chat?.ds?.model === 'second-chat' && saved.toolTipsHidden === true);
await context.close();
server.close();
