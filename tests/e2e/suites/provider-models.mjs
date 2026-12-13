import { setup, ok, ext } from '../harness.mjs';

const { context, server } = await setup({ storage: { providerChain: [] } });
for (const [key, models, preferred] of [
  ['sk-or-v1-test', ['openrouter/free', 'example/model:free', 'openai/gpt-4o-mini'], 'openai/gpt-4o-mini'],
  ['KIMI_API_KEY=test', ['moonshot-v1-8k', 'moonshot-v1-128k', 'kimi-k2.5'], 'kimi-k2.5'],
]) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${ext}/panel.html`);
  await page.waitForSelector('.onboard-key');
  await page.evaluate((models) => {
    chrome.permissions.request = async () => true;
    globalThis.fetch = async (url) => Response.json({ data: url.endsWith('/key') ? { usage: 0 } : models.map((id) => ({ id })) });
  }, models);
  await page.fill('.onboard-key', key);
  await page.press('.onboard-key', 'Enter');
  await page.waitForSelector('#onboard[hidden]', { state: 'attached', timeout: 4000 });
  const provider = await page.evaluate(async () => (await chrome.storage.local.get('providers')).providers.at(-1));
  ok('prefers ' + preferred, provider.defaultModel === preferred, provider.defaultModel);
  await page.evaluate(() => chrome.storage.local.set({ providerChain: [] }));
  await page.close();
}
await context.close();
server.close();
