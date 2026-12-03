import { setup, ok } from '../harness.mjs';
const { context, sw, panel, server } = await setup();
const hook = (id, name, url, extra = {}) => ({ id, name, description: '', inputSchema: '', url, method: 'POST', bodyTemplate: '', timeoutSeconds: 20, enabled: false, ...extra });
await sw.evaluate((webhookTools) => chrome.storage.local.set({ webhookTools }), [
  hook('h1', 'old_hook', 'http://margin-public.invalid/hook'),
  hook('h2', 'bad_schema', 'https://hooks.example.com/s', { inputSchema: 'not json' }),
  hook('h3', 'good_hook', 'https://hooks.example.com/g'),
  hook('h4', 'good_hook', 'https://hooks.example.com/twin'),
]);
const storedHooks = async () => (await sw.evaluate(() => chrome.storage.local.get('webhookTools'))).webhookTools;
const switchOf = (id) => panel.locator(`#tools-pop input[data-webhook-id="${id}"]`);
const problem = () => panel.locator('#tools-pop .tools-problem');
const enable = async (id) => {
  await switchOf(id).click();
  await panel.waitForTimeout(500);
};

await panel.waitForFunction(() => document.querySelector('#tools-pop input[data-webhook-id="h4"]'));
await panel.click('#tools-chip');
await panel.waitForSelector('#tools-pop:popover-open');
const before = await storedHooks();

await enable('h1');
ok('the popover refuses to turn on a plain-http webhook', !await switchOf('h1').isChecked(), String(await switchOf('h1').isChecked()));
ok('the refusal says why in the popover', await problem().isVisible() && (await problem().textContent()).includes('old_hook gửi dữ liệu trang qua http://'), await problem().textContent().catch(() => ''));
ok('the refused plain-http switch left stored webhooks unchanged', JSON.stringify(await storedHooks()) === JSON.stringify(before), JSON.stringify(await storedHooks()));

await enable('h2');
ok('the popover refuses a webhook whose schema Save would refuse', !await switchOf('h2').isChecked() && (await problem().textContent()).includes('Schema đầu vào của bad_schema'), await problem().textContent().catch(() => ''));
ok('the refused schema switch left stored webhooks unchanged', JSON.stringify(await storedHooks()) === JSON.stringify(before), JSON.stringify(await storedHooks()));

await enable('h3');
const afterGood = await storedHooks();
ok('the popover still turns on a webhook Save would take', afterGood.find((item) => item.id === 'h3').enabled === true, JSON.stringify(afterGood));

await panel.waitForFunction(() => document.querySelector('#tools-pop input[data-webhook-id="h3"]')?.checked);
await enable('h4');
ok('the popover refuses a second webhook with an enabled one\'s name', !await switchOf('h4').isChecked() && (await problem().textContent()).includes('cùng tên good_hook'), await problem().textContent().catch(() => ''));
ok('the refused duplicate switch left stored webhooks unchanged', JSON.stringify(await storedHooks()) === JSON.stringify(afterGood), JSON.stringify(await storedHooks()));
await context.close(); server.close();
