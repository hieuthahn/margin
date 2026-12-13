import { ok } from '../harness.mjs';
import { launch } from '../subscription-fixture.mjs';

const { context, open, read, sw } = await launch({ granted: false });
await context.addInitScript(() => {
  globalThis.calls = [];
  globalThis.mode = 'denied';
  chrome.permissions.request = async (request) => {
    globalThis.access = request;
    return globalThis.mode !== 'denied';
  };
  chrome.identity.launchWebAuthFlow = async ({ url }) => {
    globalThis.calls.push('auth');
    if (globalThis.mode === 'cancel') throw Error('private');
    if (globalThis.mode === 'wait') await new Promise((resolve) => { globalThis.resume = resolve; });
    return new URL(url).searchParams.get('callback_url') + '?code=private';
  };
  globalThis.fetch = async (url, init) => {
    if (!url.startsWith('https://openrouter.ai/api/v1/')) throw Error('wrong host');
    const path = url.split('/v1/').at(-1);
    globalThis.calls.push(path);
    if (path === 'auth/keys') return Response.json({ key: 'sk-or-v1-secret' });
    if (init.headers.Authorization !== 'Bearer sk-or-v1-secret') throw Error('wrong key');
    if (path === 'key' && globalThis.mode === 'malformed') return Response.json({});
    if (path === 'key') return Response.json({ data: { usage: 0 } }, { status: globalThis.mode === 'invalid' ? 401 : 200 });
    if (path === 'models') return Response.json({ data: [{ id: 'openai/gpt-4o-mini' }] });
    throw Error('unexpected endpoint');
  };
});
const before = await read();
const page = await open();
await page.click('#onboard-provider .dd-trigger');
await page.locator('#onboard-provider .dd-opt').filter({ hasText: 'OpenRouter' }).click();
const sign = page.locator('.plan-signin');
const ready = await sign.isVisible();
ok('OpenRouter offers browser login', ready);
if (ready) {
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const mode of ['denied', 'cancel', 'invalid', 'wait']) {
    await page.evaluate((mode) => { globalThis.mode = mode; globalThis.calls = []; }, mode);
    await sign.click();
    if (mode === 'wait') {
      await page.waitForFunction(() => Boolean(globalThis.resume));
      ok('the pending login locks setup', await sign.isDisabled());
      await page.screenshot({ path: 'plans-pending-dark.png' });
      await sw.evaluate(() => chrome.storage.local.set({ accountSelection: { chatgpt: ['other'] } }));
      await page.evaluate(() => globalThis.resume());
    }
    await page.waitForSelector('.onboard-status.is-error', { timeout: 3500 });
    const state = await read();
    ok(mode + ' never leaks a key or overwrites settings', !/private|secret/.test(await page.innerText('#onboard')) && (mode === 'wait'
      ? JSON.stringify(state.accountSelection) === '{"chatgpt":["other"]}' && !state.providers
      : JSON.stringify(state) === JSON.stringify(before)));
    if (mode === 'wait') ok('discarded setup exchanges no authorization code', await page.evaluate(() => globalThis.calls.join() === 'auth'));
    if (mode === 'denied') ok('denial prevents browser login', await page.evaluate(() => !globalThis.calls.length));
    if (mode === 'cancel') {
      await page.waitForTimeout(350);
      await page.screenshot({ path: 'plans-error-dark.png' });
    }
  }
  await page.evaluate(() => { globalThis.mode = 'ok'; globalThis.calls = []; });
  await sign.click();
  await page.waitForSelector('#onboard[hidden]', { state: 'attached', timeout: 4000 });
  const saved = await read();
  const [provider] = saved.providers;
  ok('a verified key is committed with a chat model', provider.defaultModel === 'openai/gpt-4o-mini' && saved.providerKeys[provider.id] === 'sk-or-v1-secret' && saved.providerChain[0].id === provider.id);
  ok('auth requests are confined to OpenRouter', await page.evaluate(() => globalThis.access.origins.join() === 'https://openrouter.ai/*' && globalThis.calls.join() === 'auth,auth/keys,key,models'));
  await page.close();
  const options = await open('options.html#providers');
  await options.click('#provider-preset-slot .dd-trigger');
  await options.locator('#provider-preset-slot .dd-opt').filter({ hasText: 'OpenRouter' }).click();
  await options.click('#add-provider');
  const row = options.locator('.provider[data-id^="openrouter-"]').last();
  const button = row.locator('.plan-signin');
  await options.evaluate(() => { globalThis.mode = 'wait'; });
  await button.click();
  await options.waitForFunction(() => Boolean(globalThis.resume));
  const url = row.locator('[data-field="baseUrl"]');
  await url.fill('https://example.org/v1');
  await options.evaluate(() => globalThis.resume());
  await options.waitForTimeout(250);
  ok('changed endpoint cannot receive a late credential', !await button.isVisible() && !await row.locator('[data-field="key"]').inputValue());
  ok('editing the endpoint cancels the code exchange', await options.evaluate(() => !globalThis.calls.includes('auth/keys')));
  await url.fill('https://openrouter.ai/api/v1');
  await options.evaluate(() => { globalThis.mode = 'ok'; });
  await button.click();
  await row.locator('.result.ok').waitFor({ timeout: 3000 });
  ok('a second login stays a draft until Save', await row.locator('[data-field="key"]').inputValue() === 'sk-or-v1-secret' && JSON.stringify(saved) === JSON.stringify(await read()));
  await row.locator('[data-field="key"]').fill('sk-or-v1-secret ');
  await url.fill('https://example.org/v1');
  ok('changing the URL detaches the generated key', !await row.locator('[data-field="key"]').inputValue());
  await url.fill('https://openrouter.ai/api/v1/');
  await row.locator('[data-field="key"]').fill('sk-or-v1-secret');
  for (const mode of ['invalid', 'malformed']) {
    await options.evaluate((mode) => { globalThis.mode = mode; globalThis.calls = []; }, mode);
    await row.locator('[data-action="test"]').click();
    await row.locator('.result.fail, .result.ok').waitFor();
    ok('OpenRouter refuses ' + mode + ' key verification', await row.locator('.result.fail').count() === 1 && await options.evaluate(() => globalThis.calls.join() === 'key'));
    if (mode === 'invalid') await url.fill('https://openrouter.ai/api/v1');
  }
  await url.fill('https://openrouter.ai/api/v1/custom');
  ok('a manual key survives editing only the path', await row.locator('[data-field="key"]').inputValue() === 'sk-or-v1-secret');
  await url.fill('https://example.org/v1');
  ok('changing the origin removes a pasted key before requesting a balance', !await row.locator('[data-field="key"]').inputValue() && JSON.stringify(saved) === JSON.stringify(await read()));
}
await context.close();
