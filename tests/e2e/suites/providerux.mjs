import { setup, ok, ext, showPane } from '../harness.mjs';

const { context, sw, server } = await setup();
const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html#providers`);
await showPane(options, 'providers');
const row = options.locator('.provider[data-id="ds"]');
const result = () => row.locator('.result').textContent();
const testRow = async () => {
  await row.locator('[data-action="test"]').click();
  await options.waitForFunction(() => /ok|fail/.test(document.querySelector('.provider[data-id="ds"] .result').className), null, { timeout: 8000 });
};
if (!await row.locator('[data-field="key"]').isVisible()) {
  await row.locator('[data-action="edit"]').click();
}

await options.evaluate(() => {
  chrome.permissions.request = async () => false;
});
await testRow();
ok('denying the origin prompt says access was not granted, not a network error', (await result()).startsWith('Margin chưa được cấp quyền truy cập 127.0.0.1'), await result());
await options.reload();
await showPane(options, 'providers');
if (!await row.locator('[data-field="key"]').isVisible()) {
  await row.locator('[data-action="edit"]').click();
}

await row.locator('[data-field="key"]').fill('bad');
await testRow();
ok('a 401 while testing names a wrong key in plain words', (await result()).startsWith('API key sai hoặc không thuộc dịch vụ này (HTTP 401)'), await result());

await row.locator('[data-field="key"]').fill('  export DEEPSEEK_API_KEY="k"  ');
await row.locator('[data-field="key"]').blur();
ok('a pasted shell line is cleaned down to the key in the field', (await row.locator('[data-field="key"]').inputValue()) === 'k', await row.locator('[data-field="key"]').inputValue());
await options.evaluate(() => document.getElementById('options').requestSubmit());
await options.waitForFunction(() => document.querySelector('#status').textContent === 'Đã lưu.', null, { timeout: 5000 }).catch(() => {});
ok('the cleaned key is what gets saved', (await sw.evaluate(() => chrome.storage.local.get('providerKeys'))).providerKeys.ds === 'k');

await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: '' })), taskModels: {} })));
await options.reload();
await showPane(options, 'providers');
await options.evaluate(() => document.getElementById('options').requestSubmit());
await options.waitForTimeout(400);
const focus = await options.evaluate(() => ({ inField: Boolean(document.activeElement?.closest('.provider[data-id="ds"] [data-field="defaultModel"]')), open: !document.querySelector('.provider[data-id="ds"] .provider-body').hidden }));
ok('saving without a default model opens that provider and focuses its model field', focus.inField && focus.open, JSON.stringify(focus));
ok('the refused save left the stored model empty', (await sw.evaluate(() => chrome.storage.local.get('providers'))).providers.find((p) => p.id === 'ds').defaultModel === '');

const errorPage = await context.newPage();
const panelError = async (model) => {
  await sw.evaluate((m) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: m })), providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], taskModels: {} })), model);
  await errorPage.goto(`chrome-extension://${ext}/panel.html`);
  await errorPage.waitForSelector('.preset');
  await errorPage.fill('#prompt', 'Xin chào');
  await errorPage.press('#prompt', 'Enter');
  await errorPage.waitForSelector('.error-text', { timeout: 15000 });

  return errorPage.textContent('.error-text');
};
const limited = await panelError('limited');
ok('a 429 reads as a used-up quota and keeps the provider detail', limited.startsWith('Đã hết hạn mức hoặc gửi quá nhanh (HTTP 429).') && limited.includes('Rate limit exceeded'), limited);
const gone = await panelError('gone');
ok('a 404 points at the base URL and model name and keeps the provider detail', gone.startsWith('Không tìm thấy (HTTP 404).') && gone.includes('base URL') && gone.includes('This model is no longer available.'), gone);
await context.close();
server.close();
