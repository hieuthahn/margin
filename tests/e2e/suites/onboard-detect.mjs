import { setup, ok, ext } from '../harness.mjs';

const { context, sw, server } = await setup({ storage: { providerChain: [] } });
const open = async () => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 375, height: 850 });
  await page.goto(`chrome-extension://${ext}/panel.html`);
  await page.waitForSelector('.onboard-key');
  return page;
};
const page = await open();
await page.evaluate(() => {
  globalThis.requests = [];
  chrome.permissions.request = async () => true;
  globalThis.fetch = async (url, init) => {
    globalThis.requests.push([url, init.headers['x-api-key']]);
    return Response.json({ data: [{ id: 'claude-sonnet-4-5' }, { id: 'claude-haiku-4-5' }] });
  };
});
await page.fill('.onboard-key', 'sk-ant-fixture');
ok('an Anthropic key changes the selected provider locally', await page.evaluate(() => document.getElementById('onboard-provider')?.value === 'anthropic' && globalThis.requests.length === 0));
await page.emulateMedia({ colorScheme: 'light' });
await page.waitForTimeout(500);
await page.screenshot({ path: 'provider-light.png' });
await page.press('.onboard-key', 'Enter');
await page.waitForSelector('#onboard[hidden]', { state: 'attached', timeout: 4000 });
ok('only Anthropic receives its key', await page.evaluate(() => JSON.stringify(globalThis.requests) === JSON.stringify([['https://api.anthropic.com/v1/models?limit=1000', 'sk-ant-fixture']])));
const { providers, providerChain } = await sw.evaluate(() => chrome.storage.local.get(['providers', 'providerChain']));
ok('connected model comes first and keeps previous providers', providers.length === 2 && providers[1].preset === 'anthropic' && providers[1].defaultModel === 'claude-haiku-4-5' && providerChain[0].id === providers[1].id);
await page.close();
await sw.evaluate(() => chrome.storage.local.set({ providerChain: [] }));
const next = await open();
await next.evaluate(() => { globalThis.fetch = () => { throw Error('unexpected request'); }; });
await next.emulateMedia({ colorScheme: 'dark' });
await next.fill('.onboard-key', 'sk-ambiguous');
await next.press('.onboard-key', 'Enter');
await next.waitForSelector('.onboard-status.is-error', { timeout: 3000 });
await next.waitForTimeout(500);
await next.screenshot({ path: 'provider-dark.png' });
const size = await next.evaluate(() => {
  const controls = [...document.querySelectorAll('#onboard-provider .dd-trigger, .onboard-link, .onboard-key, .onboard-field button')];
  return controls.map((node) => node.offsetHeight);
});
ok('the provider selector and key controls share a height', size.length === 4 && size.every((height) => height === size[0]), size);
await next.click('#onboard-provider .dd-trigger');
await next.waitForTimeout(350);
await next.screenshot({ path: 'provider-selected-dark.png' });
await next.locator('#onboard-provider .dd-opt').filter({ hasText: 'DeepSeek' }).click();
await next.evaluate(() => {
  chrome.permissions.request = () => new Promise(() => {});
});
await next.fill('.onboard-key', 'sk-ambiguous');
await next.press('.onboard-key', 'Enter');
await next.waitForSelector('.onboard-field.is-busy');
await next.waitForTimeout(350);
await next.screenshot({ path: 'provider-busy-dark.png' });
ok('connection locks the destination until the result arrives', await next.isDisabled('#onboard-provider button') && await next.isDisabled('.onboard-field button'));
await context.close();
server.close();
