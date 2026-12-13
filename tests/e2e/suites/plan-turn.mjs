import { ext, ok, setup } from '../harness.mjs';
import { distDir } from '../paths.mjs';

const { context, server, sw } = await setup({ extPath: distDir, storage: { providerChain: [] } });
const page = await context.newPage();
await page.addInitScript(() => {
  globalThis.access = [];
  globalThis.requests = [];
  chrome.permissions.request = async (request) => {
    globalThis.access.push(request);
    return !request.permissions?.includes('identity');
  };
  globalThis.fetch = async (url, options) => {
    const key = options.headers.Authorization;
    const model = url.startsWith('https://api.poe.com/') ? 'gemini-3.5-flash-lite' : 'gemini-3-5-flash-lite';
    globalThis.requests.push({ url, key });
    if (url === 'https://api.poe.com/usage/current_balance') return Response.json({ current_point_balance: 2000 });
    if (url === 'https://api.venice.ai/api/v1/api_keys/rate_limits') return Response.json({ data: { accessPermitted: true, balances: { BUNDLED_CREDITS: 3 } } });
    if (url.endsWith('/models')) {
      const chat = { type: 'text', supported_endpoints: ['/v1/chat/completions'], architecture: { input_modalities: ['text'], output_modalities: ['text'] } };
      return Response.json({ data: [{ id: 'another-chat', ...chat }, { id: model, ...chat }] });
    }
    if (url.endsWith('/chat/completions') && JSON.parse(options.body).model === model) {
      return new Response('data: {"choices":[{"delta":{"content":"Plan reply"}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    }
    throw Error('Unexpected endpoint');
  };
});
const open = async () => {
  await page.goto(`chrome-extension://${ext}/panel.html`);
  await page.waitForSelector('.onboard-key');
};
await open();
await page.click('#onboard-provider .dd-trigger');
await page.locator('#onboard-provider .dd-opt').filter({ hasText: 'OpenRouter' }).click();
await page.click('.plan-signin');
await page.waitForSelector('.onboard-status.is-error');
ok('the production manifest requests identity only on click with the OpenRouter origin', await page.evaluate(() => globalThis.access.length === 1 && globalThis.access[0].permissions.join() === 'identity' && globalThis.access[0].origins.join() === 'https://openrouter.ai/*' && !globalThis.requests.length));

for (const [preset, key, base] of [
  ['poe', 'one', 'https://api.poe.com/v1'],
  ['poe', 'two', 'https://api.poe.com/v1'],
  ['venice', 'three', 'https://api.venice.ai/api/v1'],
]) {
  await sw.evaluate(() => chrome.storage.local.set({ providerChain: [] }));
  await open();
  await page.fill('.onboard-key', preset.toUpperCase() + '_API_KEY=' + key);
  await page.press('.onboard-key', 'Enter');
  await page.waitForSelector('#onboard[hidden]', { state: 'attached', timeout: 4000 });
  await page.fill('#prompt', 'hello');
  await page.press('#prompt', 'Enter');
  await page.waitForSelector('.message.assistant:has-text("Plan reply")', { timeout: 5000 });
  const turns = await page.evaluate(() => globalThis.requests.filter(({ url }) => url.endsWith('/chat/completions')));
  ok(preset + ' streams only with its own selected key and chat model', turns.length === 1 && turns[0].key === 'Bearer ' + key && turns[0].url === base + '/chat/completions');
}
const { providers, providerKeys } = await sw.evaluate(() => chrome.storage.local.get(['providers', 'providerKeys']));
ok('separate accounts of the same service retain independent credentials', providers.filter((provider) => provider.preset === 'poe').map(({ id }) => providerKeys[id]).join() === 'one,two');
await context.close();
server.close();
