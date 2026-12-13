import { ok } from '../harness.mjs';
import { launch } from '../subscription-fixture.mjs';

const provider = { id: 'or', preset: 'openrouter', label: 'Work', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'openai/gpt-4o-mini', browserLogin: true };
const { context, read, open } = await launch({ storage: {
  providers: [provider], providerKeys: { or: 'sk-or-v1-test' }, providerChain: [{ id: 'or', enabled: true }],
} });
await context.addInitScript(() => { globalThis.fetch = async () => Response.json({ data: { usage: 0 } }); });
const page = await open('options.html#providers');
const row = page.locator('.provider[data-id="or"]');
await row.locator('[data-action="edit"]').click();
await row.locator('[data-field="label"]').fill('Personal');
await page.evaluate(() => new Promise((resolve) => {
  navigator.locks.request('margin:providers', () => new Promise((release) => {
    globalThis.release = release;
    resolve();
  }));
}));
await page.click('form .save');
await page.waitForFunction(async () => (await navigator.locks.query()).pending.some(({ name }) => name === 'margin:providers'));
await row.locator('[data-field="baseUrl"]').fill('https://example.org/v1');
await page.evaluate(() => globalThis.release());
await page.waitForFunction(async () => (await chrome.storage.local.get('providers')).providers[0].label === 'Personal');
await page.waitForTimeout(250);
const saved = await read();
ok('saving keeps the key paired with its original origin across a concurrent edit', saved.providers[0].baseUrl === provider.baseUrl && saved.providerKeys.or === 'sk-or-v1-test');
ok('the next edit stays unsaved', !await page.isDisabled('form .save') && !await row.locator('[data-field="key"]').inputValue());
const url = row.locator('[data-field="baseUrl"]');
const key = row.locator('[data-field="key"]');
await url.fill(provider.baseUrl);
ok('restoring a saved URL restores its original key and clean form', await key.inputValue() === saved.providerKeys.or && await page.isDisabled('form .save'));
await url.fill(provider.baseUrl + '/other');
ok('restoring the login keeps its restriction to the official endpoint', !await key.inputValue());
await url.fill(provider.baseUrl);
await key.fill('');
await url.fill('https://example.org/v1');
await url.fill(provider.baseUrl);
ok('undoing a URL edit never undoes an explicit key deletion', !await key.inputValue());
await page.reload();
await row.locator('[data-action="edit"]').click();
await url.fill('https://example.org/v1');
await page.click('form .save');
await page.waitForFunction(async () => (await chrome.storage.local.get('providers')).providers[0].baseUrl === 'https://example.org/v1');
await page.waitForSelector('form .save:disabled');
await url.fill(provider.baseUrl);
ok('switching back after saving a new host never resurrects a removed key', !await key.inputValue() && !(await read()).providerKeys.or);
await context.close();
