import { setup, ok, ext, showPane } from '../harness.mjs';
const { context, sw, server, port } = await setup();
const base = `http://127.0.0.1:${port}/v1`;
const lanProvider = { id: 'lan', preset: 'custom', label: 'LAN box', baseUrl: 'http://192.168.1.20:11434/v1', defaultModel: 'm-a', models: ['m-a'] };
const lanHook = { id: 'h1', name: 'lan_hook', description: 'Old hook.', inputSchema: '{"type":"object"}', url: 'http://10.0.0.9/hook', method: 'POST', bodyTemplate: '', timeoutSeconds: 20, enabled: false };

const openWith = async (storage) => {
  await sw.evaluate((values) => chrome.storage.local.set({ toolTipsHidden: false, webhookTools: [], webhookHeaders: {}, ...values }), storage);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${ext}/options.html#general`);
  await options.waitForSelector('#pane-general:not([hidden])');
  await options.evaluate(() => {
    chrome.permissions.request = async () => true;
  });

  return options;
};
const save = async (options) => {
  await showPane(options, 'general');
  await options.click('.save');
  await options.waitForTimeout(400);

  return options.evaluate(() => ({ status: document.getElementById('status').textContent, pane: location.hash, focused: document.activeElement?.dataset.field ?? document.activeElement?.dataset.webhookField ?? '' }));
};
const tipsHidden = async () => (await sw.evaluate(() => chrome.storage.local.get('toolTipsHidden'))).toolTipsHidden;

const withProvider = await openWith({
  providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: ['m-a'] }, lanProvider],
  providerChain: [{ id: 'ds', enabled: true }, { id: 'lan', enabled: false }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { ds: 'k', lan: 'secret' },
});
ok('the disabled LAN provider is loaded into the form', await withProvider.$('.provider[data-id="lan"]') !== null);
await withProvider.uncheck('#showTips');
const providerSave = await save(withProvider);
ok('a disabled provider keyed over http to a LAN host does not block Save', await tipsHidden() === true && !providerSave.status.includes('https://'), JSON.stringify(providerSave));
await showPane(withProvider, 'providers');
await withProvider.check('.provider[data-id="lan"] [data-field="enabled"]');
const enabledSave = await save(withProvider);
ok('enabling that provider still blocks Save on its base URL', enabledSave.status.includes('LAN box') && enabledSave.status.includes('https://') && enabledSave.pane === '#providers' && enabledSave.focused === 'baseUrl', JSON.stringify(enabledSave));
await withProvider.close();

const withHook = await openWith({ toolTipsHidden: true, webhookTools: [lanHook], providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: ['m-a'] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' } });
await withHook.check('#showTips');
const hookSave = await save(withHook);
ok('a disabled webhook over http to a LAN host does not block Save', await tipsHidden() === false && !hookSave.status.includes('https://'), JSON.stringify(hookSave));
await showPane(withHook, 'tools');
await withHook.check('#webhook-list .webhook [data-webhook-field="enabled"]');
const hookEnabledSave = await save(withHook);
const storedHook = (await sw.evaluate(() => chrome.storage.local.get('webhookTools'))).webhookTools[0];
ok('enabling that webhook still blocks Save', hookEnabledSave.status.includes('lan_hook') && hookEnabledSave.status.includes('https://') && storedHook.enabled === false, JSON.stringify({ hookEnabledSave, enabled: storedHook.enabled }));
await context.close(); server.close();
