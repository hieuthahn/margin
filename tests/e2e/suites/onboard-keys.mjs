import { setup, ok, ext } from '../harness.mjs';

const { context, server } = await setup({ storage: { providerChain: [] } });
const page = await context.newPage();
await page.goto(`chrome-extension://${ext}/panel.html`);
await page.waitForSelector('.onboard-key');
await page.evaluate(() => {
  globalThis.requests = 0;
  chrome.permissions.request = async () => true;
  globalThis.fetch = async () => { globalThis.requests++; throw Error('unexpected request'); };
});
for (const [text, preset] of [
  ['export DEEPSEEK_API_KEY="sk-foo"', 'deepseek'],
  ['sk-proj-foo', 'openai'],
  ['sk-or-v1-foo', 'openrouter'],
  ['gsk_foo', 'groq'],
  ['xai-foo', 'xai'],
  ['sk-ant-foo', 'anthropic'],
]) {
  await page.fill('.onboard-key', text);
  ok(`recognizes ${preset} without sending the key`, await page.evaluate((name) => document.querySelector('#onboard-provider').value === name && !globalThis.requests, preset));
}
await page.fill('.onboard-key', 'opaque-replacement');
await page.press('.onboard-key', 'Enter');
await page.waitForSelector('.onboard-status.is-error');
ok('an unrecognized replacement key never goes to the previously detected service', await page.evaluate(() => globalThis.requests === 0));
await context.close();
server.close();
