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
await settings.waitForSelector('.settings-nav');
await settings.click('.settings-nav a[data-pane-link="providers"]');
await settings.press('.settings-nav a[data-pane-link="providers"]', 'Escape');
await panel.waitForSelector('#settings-view[hidden]', { state: 'attached', timeout: 3000 }).catch(() => {});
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
await context.close(); server.close();
