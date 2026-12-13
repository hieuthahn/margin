import { ext, ok, setup, showPane } from '../harness.mjs';
import { fetchModels } from '../../../src/providers.js';
import { formatAmounts, readBalance } from '../../../src/provider-balance.js';

const poe = { id: 'poe', preset: 'poe', label: 'Poe', baseUrl: 'https://api.poe.com/v1/' };
const venice = { id: 'venice', preset: 'venice', label: 'Venice', baseUrl: 'https://api.venice.ai/api/v1' };
const access = {
  poe: 'https://api.poe.com/usage/current_balance',
  venice: 'https://api.venice.ai/api/v1/api_keys/rate_limits',
};
const chat = { input_modalities: ['text', 'image'], output_modalities: ['text'] };
const models = {
  'https://api.poe.com/v1/models': [
    { id: 'assistant', supported_endpoints: ['/v1/chat/completions'], architecture: chat },
    { id: 'video', supported_endpoints: ['/v1/chat/completions'], architecture: { ...chat, output_modalities: ['video'] } },
    { id: 'audio', supported_endpoints: ['/v1/chat/completions'], architecture: { ...chat, input_modalities: ['audio'] } },
    { id: 'other', supported_endpoints: ['/v1/responses'], architecture: chat },
  ],
  'https://api.venice.ai/api/v1/models': [
    { id: 'llama', type: 'text' },
    { id: 'offline', type: 'text', model_spec: { offline: true } },
    { id: 'image', type: 'image' },
  ],
};

const calls = [];
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const key = init.headers.Authorization;
  calls.push({ url, key, method: init.method ?? 'GET' });
  if (models[url] && key === 'Bearer empty') return Response.json({ data: [{ type: 'text', id: '' }] });
  if (models[url]) return Response.json({ data: models[url] });
  if (url === 'https://example.org/v1/models') return Response.json({ data: [{ id: 'custom' }] });
  if (!key || key === 'Bearer bad') return Response.json({}, { status: 401 });
  if (key === 'Bearer malformed') return Response.json({});
  if (url === access.poe) return Response.json({ current_point_balance: 0 });
  if (url === access.venice) return Response.json({ data: { accessPermitted: key !== 'Bearer denied', balances: { USD: 200, DIEM: 12, BUNDLED_CREDITS: 7.5 } } });
  return Response.json({}, { status: 404 });
};
try {
  for (const provider of [poe, venice]) {
    const { id, baseUrl } = provider;
    for (const apiKey of ['bad', 'malformed', ...(id === 'venice' ? ['denied'] : [])]) {
      const before = calls.length;
      const error = await fetchModels({ baseUrl, apiKey }).catch((reason) => reason);
      ok(`${id} rejects ${apiKey} access before reading public models`, error instanceof Error && calls.length === before + 1 && calls[before].url === access[id] && calls[before].key === `Bearer ${apiKey}`);
    }
    const { ids } = await fetchModels({ baseUrl, apiKey: 'valid' });
    ok(`${id} lists only available text chat models`, ids.length === 1 && ids[0] === (id === 'poe' ? 'assistant' : 'llama'), ids);
    ok(`${id} hides missing balances`, await readBalance({ ...provider, apiKey: 'malformed' }) === null);
  }
  const empty = await fetchModels({ baseUrl: venice.baseUrl, apiKey: 'empty' }).catch((reason) => reason);
  ok('Venice cannot connect with an empty list of usable model IDs', empty instanceof Error);
  const balances = await Promise.all([poe, venice].map((provider) => readBalance({ ...provider, apiKey: 'valid' })));
  ok('Poe shows zero points as points', balances[0]?.kind === 'left' && formatAmounts(balances[0]) === '0 points');
  ok('Venice distinguishes included dollars from cash and DIEM', balances[1]?.kind === 'left' && /\$7\.50/.test(formatAmounts(balances[1])) && !/200|12/.test(formatAmounts(balances[1])));
  const before = calls.length;
  const custom = { ...poe, baseUrl: 'https://example.org/v1', apiKey: 'custom' };
  const { ids } = await fetchModels(custom);
  ok('a changed URL never sends a custom key to Poe', await readBalance(custom) === null && calls.length === before + 1 && ids[0] === 'custom');
  ok('checking an account never submits a paid prompt', calls.every(({ method }) => method === 'GET'));
} finally {
  globalThis.fetch = nativeFetch;
}

const { context, server, sw, page } = await setup();
try {
  await page.close();
  const providers = [poe, venice].map((provider) => ({ ...provider, defaultModel: 'saved', models: ['saved'] }));
  await sw.evaluate((providers) => chrome.storage.local.set({
    providers,
    providerChain: providers.map(({ id }) => ({ id, enabled: id === 'poe' })),
    providerKeys: { poe: 'fixture-poe', venice: 'fixture-venice' },
    uiLanguage: 'vi',
  }), providers);
  const settings = await context.newPage();
  await settings.addInitScript(({ access, models }) => {
    globalThis.fetch = async (url, init) => {
      if (models[url]) return Response.json({ data: models[url] });
      if (url === access.poe && init.headers.Authorization === 'Bearer fixture-poe') return Response.json({ current_point_balance: 13500 });
      if (url === access.venice && init.headers.Authorization === 'Bearer fixture-venice') return Response.json({ data: { accessPermitted: true, balances: { BUNDLED_CREDITS: globalThis.credits ?? 7.5 } } });
      return Response.json({}, { status: 401 });
    };
  }, { access, models });
  await settings.goto(`chrome-extension://${ext}/options.html#providers`);
  await showPane(settings, 'providers');
  const row = settings.locator('.provider[data-id="venice"]');
  await row.locator('[data-action="edit"]').click();
  const read = () => sw.evaluate(() => chrome.storage.local.get(['providerChain', 'providerKeys', 'providers']));
  const saved = await read();
  const text = await settings.locator('.provider-balance').allTextContents();
  ok('settings show localized Poe points and included Venice credits', text.some((s) => s.includes('13.500 điểm')) && text.some((s) => /7,50/.test(s) && /gói/.test(s)), text);
  await settings.screenshot({ path: 'plan-access.png' });
  await settings.emulateMedia({ colorScheme: 'dark' });
  await settings.evaluate(() => { globalThis.credits = 0; });
  await row.locator('[data-action="test"]').click();
  await row.locator('.result.ok').waitFor();
  ok('checking an exhausted plan drops the old positive balance immediately', !await row.locator('.provider-balance').count());
  await row.locator('[data-field="key"]').fill('invalid');
  await row.locator('[data-action="test"]').click();
  await row.locator('.result.fail, .result.ok').waitFor();
  ok('the public catalog cannot make a bad Venice key look connected', await row.locator('.result.fail').count() === 1 && await row.locator('.provider-balance').count() === 0);
  ok('a failed account check preserves the saved key, model and provider chain', JSON.stringify(saved) === JSON.stringify(await read()));
  await settings.screenshot({ path: 'plan-access-dark.png' });
} finally {
  await context.close();
  server.close();
}
