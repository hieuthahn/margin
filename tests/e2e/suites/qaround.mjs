import { setup, ok, ext, showPane } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup();
await sw.evaluate(async () => {
  const { providers, providerKeys } = await chrome.storage.local.get(['providers', 'providerKeys']);
  await chrome.storage.local.set({ providers: [{ id: 'off', preset: 'custom', label: 'Tắt máy', baseUrl: 'http://127.0.0.1:9/v1', defaultModel: 'x', models: ['x'] }, ...providers], providerKeys: { ...providerKeys, off: 'k' }, providerChain: [{ id: 'off', enabled: true }, { id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }] });
});
await panel.waitForTimeout(500);
await panel.fill('#prompt', 'Xin chào'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.reply-copy', { timeout: 20000 });
const note = await panel.$$eval('.message.meta', (all) => all.map((m) => m.textContent.trim()).find((x) => x.includes('chuyển sang')) ?? '');
ok('a fallback note reads as one sentence', note === 'Tắt máy gặp lỗi, chuyển sang DeepSeek.', note);

await panel.click('#open-options');
const settings = await (await panel.waitForSelector('#settings-frame')).contentFrame();
await settings.waitForSelector('html.embedded .settings-nav');
await settings.click('.settings-nav a[data-pane-link="providers"]');
await settings.press('.settings-nav a[data-pane-link="providers"]', 'Escape');
await panel.waitForFunction(() => document.getElementById('settings-view').hidden && document.activeElement?.id === 'open-options', null, { timeout: 3000 }).catch(() => {});
ok('Escape inside settings closes them and returns focus to the settings button', await panel.$eval('#settings-view', (v) => v.hidden) && await panel.evaluate(() => document.activeElement?.id === 'open-options'));

const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html#providers`);
await showPane(options, 'providers');
await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: '' })), taskModels: {} })));
await options.reload();
await showPane(options, 'providers');
await options.evaluate(() => document.getElementById('options').requestSubmit());
await options.waitForTimeout(400);
ok('saving an enabled provider without a model says so', (await options.textContent('#status')).includes('chưa có model mặc định'), await options.textContent('#status'));

await showPane(options, 'general');
ok('general settings link the privacy policy', (await options.getAttribute('#privacy-link', 'href')).endsWith('/PRIVACY.vi.md') && (await options.textContent('#privacy-link')) === 'Chính sách riêng tư');

ok('the overlay host has no fixed 100vh height', !(await sw.evaluate(() => fetch(chrome.runtime.getURL('background.js')).then((r) => r.text()))).includes('height: 100vh !important'));
const errorPage = await context.newPage();
const errorPanel = async (model) => {
  await sw.evaluate((m) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => (p.id === 'ds' ? { ...p, defaultModel: m } : p)), providerChain: [{ id: 'ds', enabled: true }, { id: 'off', enabled: false }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], taskModels: {} })), model);
  await errorPage.goto(`chrome-extension://${ext}/panel.html`);
  await errorPage.waitForSelector('.preset');
  await errorPage.fill('#prompt', 'Xin chào'); await errorPage.press('#prompt', 'Enter');
  await errorPage.waitForSelector('.error-text', { timeout: 15000 });
  return errorPage.textContent('.error-text');
};
const busy = await errorPanel('busy');
ok('a 503 reads as an overload, not JSON', busy.startsWith('Provider đang quá tải (HTTP 503)') && !busy.includes('{'), busy);
const gone = await errorPanel('gone');
ok('an error body wrapped in an array shows its message', gone === 'HTTP 404: This model is no longer available.', gone);
await sw.evaluate((base) => chrome.storage.local.get('providerKeys').then(({ providerKeys }) => chrome.storage.local.set({ devWaitMs: { notice: 1000, offer: 2000 }, providers: [{ id: 'gm', preset: 'gemini', label: 'Gemini', baseUrl: base, defaultModel: 'models/gemini-3.8-flash-queued', models: ['models/gemini-3.8-flash-queued', 'models/gemini-3.1-flash-lite'] }], providerKeys: { ...providerKeys, gm: 'k' }, providerChain: [{ id: 'gm', enabled: true }], taskModels: {} })), `http://127.0.0.1:${server.address().port}/v1`);
await errorPage.goto(`chrome-extension://${ext}/panel.html`);
await errorPage.waitForSelector('.preset');
await errorPage.fill('#prompt', 'Xin chào'); await errorPage.press('#prompt', 'Enter');
await errorPage.waitForFunction(() => /đã chờ \d+ giây/.test(document.querySelector('.reply-pending .activity')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {});
ok('a slow first token shows how long the reply has waited', /^Gemini · models\/gemini-3\.8-flash-queued · đã chờ \d+ giây$/.test(await errorPage.textContent('.reply-pending .activity')), await errorPage.textContent('.reply-pending .activity'));
const switchButton = await errorPage.waitForSelector('.wait-switch', { timeout: 5000 });
ok('a long wait offers a faster Gemini model', (await switchButton.textContent()) === 'Chuyển sang gemini-3.1-flash-lite', await switchButton.textContent());
await switchButton.click();
await errorPage.waitForSelector('.reply-copy', { timeout: 15000 });
const metas = await errorPage.$$eval('.message.meta', (all) => all.map((m) => m.textContent.trim()));
ok('switching says why and does not read as a stop', metas.includes('Model chờ quá lâu, đã chuyển sang gemini-3.1-flash-lite.') && !metas.includes('Đã dừng.'), metas.join(' | '));
ok('the switched model answers and stays picked', (await errorPage.textContent('.message.assistant:last-of-type')).includes('Xin chào') && (await sw.evaluate(() => chrome.storage.local.get('modelOverride'))).modelOverride?.model === 'models/gemini-3.1-flash-lite');
globalThis.chrome = { runtime: { getManifest: () => ({ permissions: [] }), getURL: (x) => x }, i18n: { getUILanguage: () => 'vi' }, storage: { local: { get: async () => ({}) } } };
const { fasterGeminiModel, pickGeminiModel } = await import('../../../src/providers.js');
const picked = pickGeminiModel(['models/gemini-2.5-flash', 'models/gemini-3.5-flash', 'models/gemini-3.7-flash-preview', 'models/gemini-3.5-transcribe', 'models/gemini-3.6-flash', 'models/gemini-3.6-flash-lite']);
ok('Gemini picks the newest stable Flash', picked === 'models/gemini-3.6-flash', picked);
const geminiList = ['models/gemini-3.8-flash', 'models/gemini-3.5-flash', 'models/gemini-3.1-flash-lite', 'models/gemini-3.9-flash-preview'];
ok('a slow Flash falls back to the newest stable Flash-Lite', fasterGeminiModel(geminiList, 'models/gemini-3.8-flash') === 'models/gemini-3.1-flash-lite');
ok('without a Flash-Lite, a slow Flash falls back to an older Flash', fasterGeminiModel(['models/gemini-3.8-flash', 'models/gemini-3.5-flash'], 'models/gemini-3.8-flash') === 'models/gemini-3.5-flash' && fasterGeminiModel(geminiList, 'models/gemini-3.1-flash-lite') === '');
await context.close(); server.close();
