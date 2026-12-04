import { setup, ok, ext, showPane } from '../harness.mjs';
const { context, sw, server } = await setup();
const stored = () => sw.evaluate(() => chrome.storage.local.get(['closeOnOutsideClick', 'providerChain', 'webhookTools']));
const opt = await context.newPage();
opt.on('dialog', (dialog) => dialog.accept());
const open = async () => {
  await opt.goto(`chrome-extension://${ext}/options.html#providers`);
  await opt.reload();
  await opt.waitForSelector('#pane-providers:not([hidden])');
  await opt.evaluate(() => {
    chrome.permissions.request = async () => true;
  });
};
const flipCloseOutside = () => opt.evaluate(() => {
  const box = document.getElementById('closeOutside');
  box.checked = !box.checked;
  box.dispatchEvent(new Event('input', { bubbles: true }));
});
const save = async () => {
  await opt.evaluate(() => document.getElementById('options').requestSubmit());
  await opt.waitForFunction(() => document.querySelector('#status').textContent === 'Đã lưu.', null, { timeout: 2000 }).catch(() => {});

  return opt.textContent('#status');
};

await sw.evaluate(async () => {
  const { providers } = await chrome.storage.local.get('providers');
  await chrome.storage.local.set({
    providers: [...providers, { id: 'old', preset: 'custom', label: 'Old', baseUrl: '', defaultModel: '', models: [] }],
    providerChain: [{ id: 'ds', enabled: true }, { id: 'old', enabled: false }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
    webhookTools: [],
    closeOnOutsideClick: false,
  });
});
await open();
await flipCloseOutside();
const providerStatus = await save();
ok('a turned-off provider without a base URL does not block Save', providerStatus === 'Đã lưu.' && (await stored()).closeOnOutsideClick === true, JSON.stringify({ providerStatus, stored: await stored() }));

await opt.locator('.provider[data-id="old"] [data-field="enabled"]').check();
await flipCloseOutside();
const beforeRefusal = await stored();
const enabledStatus = await save();
ok('Save still refuses the same provider once it is on', enabledStatus.includes('Old cần base URL'), enabledStatus);
ok('the refused Save left stored settings unchanged', JSON.stringify(await stored()) === JSON.stringify(beforeRefusal), JSON.stringify(await stored()));

await sw.evaluate(async () => {
  const { providers } = await chrome.storage.local.get('providers');
  await chrome.storage.local.set({
    providers: providers.filter((p) => p.id === 'ds'),
    providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
    webhookTools: [{ id: 'h1', name: 'Bad Name', description: '', inputSchema: '', url: 'not a url', method: 'POST', bodyTemplate: '', timeoutSeconds: 20, enabled: false }],
    closeOnOutsideClick: false,
  });
});
await open();
await flipCloseOutside();
const webhookStatus = await save();
ok('a turned-off webhook with problems does not block Save', webhookStatus === 'Đã lưu.' && (await stored()).closeOnOutsideClick === true, JSON.stringify({ webhookStatus, stored: await stored() }));

await showPane(opt, 'tools');
await opt.locator('#webhook-list .webhook[data-id="h1"] [data-webhook-field="enabled"]').check();
await flipCloseOutside();
const beforeHookRefusal = await stored();
const hookStatus = await save();
ok('Save still refuses the same webhook once it is on', hookStatus.includes('Tên tool Bad Name'), hookStatus);
ok('the refused webhook Save left stored settings unchanged', JSON.stringify(await stored()) === JSON.stringify(beforeHookRefusal), JSON.stringify(await stored()));
await context.close(); server.close();
