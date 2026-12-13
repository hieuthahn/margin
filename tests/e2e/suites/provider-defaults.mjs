import { setup, ok, ext, showPane } from '../harness.mjs';

const { context, sw, server } = await setup({ model: '' });
const page = await context.newPage();
await page.goto(`chrome-extension://${ext}/options.html#providers`);
await showPane(page, 'providers');
const row = page.locator('.provider[data-id="ds"]');
const key = row.locator('[data-field="key"]');
if (!await key.isVisible()) await row.locator('[data-action="edit"]').click();
await page.evaluate(() => {
  chrome.permissions.request = async () => true;
  globalThis.fetch = async () => new Promise((resolve) => {
    globalThis.release = () => resolve(Response.json({ data: [{ id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }] }));
  });
});
const test = async () => {
  await page.evaluate(() => { globalThis.release = null; });
  await row.locator('[data-action="test"]').click();
  await page.waitForFunction(() => globalThis.release);
};
const model = () => row.locator('[data-field="defaultModel"]').evaluate((field) => field.value);
await test();
await key.fill('replacement');
await page.evaluate(() => globalThis.release());
await page.waitForTimeout(200);
ok('editing a key invalidates its in-flight connection test', !await row.locator('.result.ok').count() && !await model());
await test();
await page.evaluate(() => globalThis.release());
await row.locator('.result.ok').waitFor();
ok('a known provider suggests its chat model', await model() === 'deepseek-chat');
ok('suggesting a model does not save settings', (await sw.evaluate(() => chrome.storage.local.get('providers'))).providers[0].defaultModel === '');
await context.close();
server.close();
