import { setup, ok, ext, showPane } from '../harness.mjs';

const { context, sw, server } = await setup();
const page = await context.newPage();
await page.goto(`chrome-extension://${ext}/options.html#providers`);
await showPane(page, 'providers');
const row = page.locator('.provider[data-id="ds"]');
if (!await row.locator('[data-field="key"]').isVisible()) await row.locator('[data-action="edit"]').click();
const read = () => sw.evaluate(() => chrome.storage.local.get(['providerChain', 'providerKeys', 'providers']));
const before = await read();
await page.evaluate(() => {
  chrome.permissions.request = async () => { throw Error('Permission request unavailable'); };
  globalThis.sent = false;
  globalThis.fetch = async () => {
    globalThis.sent = true;
    return Response.json({ data: [{ id: 'unexpected' }] });
  };
});
await row.locator('[data-action="test"]').click();
await row.locator('.result.fail, .result.ok').waitFor();
ok('a failed permission prompt blocks the model request', await page.evaluate(() => !globalThis.sent));
ok('permission failure keeps settings unchanged', JSON.stringify(before) === JSON.stringify(await read()));
ok('the form reports a refused connection', await row.locator('.result.fail').count() === 1);
await context.close();
server.close();
