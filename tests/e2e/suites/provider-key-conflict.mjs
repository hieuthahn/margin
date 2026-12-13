import { setup, ok, ext } from '../harness.mjs';

const { context, sw, server } = await setup({ storage: { providerChain: [] } });
const read = () => sw.evaluate(() => chrome.storage.local.get(['providers', 'providerChain', 'providerKeys']));
const before = await read();
const page = await context.newPage();
await page.goto(`chrome-extension://${ext}/panel.html`);
await page.waitForSelector('.onboard-key');
await page.evaluate(() => {
  globalThis.sent = false;
  chrome.permissions.request = async () => true;
  globalThis.fetch = async () => {
    globalThis.sent = true;
    throw Error('unexpected request');
  };
});
await page.fill('.onboard-key', 'OPENAI_API_KEY=sk-ant-fixture');
await page.press('.onboard-key', 'Enter');
const error = page.locator('.onboard-status.is-error');
await error.waitFor();
ok('a mismatched shell variable explains how to paste only the key', /chỉ dán mã|paste only the key/i.test(await error.textContent()));
ok('conflicting service hints send nothing and keep settings intact', await page.evaluate(() => !globalThis.sent) && JSON.stringify(before) === JSON.stringify(await read()));
await page.fill('.onboard-key', 'sk-ant-fixture');
ok('pasting only the key clears the conflict and selects Anthropic', !await error.count() && await page.locator('#onboard-provider').evaluate((picker) => picker.value === 'anthropic'));
await context.close();
server.close();
