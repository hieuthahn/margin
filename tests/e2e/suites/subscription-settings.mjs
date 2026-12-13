import { ok } from '../harness.mjs';
import { launch, profiles } from '../subscription-fixture.mjs';

const { context, sw, open, read } = await launch({ storage: {
  providers: [{ id: 'api', label: 'API', preset: 'custom', baseUrl: 'https://example.test/v1', defaultModel: 'm', models: ['m'] }],
  providerChain: [{ id: 'api', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  accountOrder: { claude: ['work@example.test'] },
} });
const before = await read();
const panel = await open();
ok('existing API stays active', await panel.isHidden('#onboard'));
const page = await open('options.html#providers');
await page.setViewportSize({ width: 780, height: 950 });
const row = page.locator('.provider[data-id="chatgpt"]');
const detected = await row.locator('.provider-name span').first().filter({ hasText: '3' }).waitFor({ timeout: 2000 }).then(() => true, () => false);
ok('Settings automatically finds three ChatGPT logins and leaves services untouched', detected && JSON.stringify(before) === JSON.stringify(await read()));
await row.locator('[data-action="accounts"]').click();
await row.locator('.account').first().waitFor();
ok('Settings shows the plan in the account list', (await row.innerText()).includes('Plus'));
ok('an inactive service offers only login profiles and renders no invalid usage', await row.locator('.account').count() === 3 && !/NaN|codex-api|default/.test(await row.innerText()));
if (detected) {
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await row.screenshot({ path: 'subscription-settings-' + colorScheme + '.png' });
  }
  await page.evaluate((reply) => { globalThis.reply = { ...reply, chatgpt: reply.chatgpt.slice(0, 3) }; }, profiles);
  await row.locator('.accounts button').last().click();
  ok('rescan replaces the old list', await row.locator('.account[data-id="team@example.test"]').waitFor({ state: 'detached', timeout: 1500 }).then(() => true, () => false));
}
await sw.evaluate(() => chrome.storage.local.set({ accountsOff: { chatgpt: ['personal@example.test'] }, accountOrder: { claude: ['other@example.test'] } }));
const latest = await read();
const refreshed = page.waitForEvent('load');
await page.evaluate(() => {
  document.getElementById('showTips').click();
  document.getElementById('options').requestSubmit();
});
await page.waitForFunction(() => document.getElementById('status').classList.contains('is-error') || document.querySelector('.save').disabled);
const saved = await read();
ok('a stale form saving a general preference preserves account order and exclusions', JSON.stringify(saved.accountOrder) === JSON.stringify(latest.accountOrder) && JSON.stringify(saved.accountsOff) === JSON.stringify(latest.accountsOff));
await refreshed;
await row.locator('[data-action="accounts"]').click();
await row.locator('.account').first().waitFor();
await row.locator('[data-field="enabled"]').check();
await page.click('button.save');
await page.waitForFunction(() => document.querySelector('button.save').disabled);
const selection = await sw.evaluate(() => chrome.storage.local.get('accountSelection'));
ok('enabling a discovered service limits it to the checked logins', selection.accountSelection?.chatgpt?.join() === 'team@example.test,paused@example.test');
await page.evaluate(() => { globalThis.reply = 'error'; });
await row.locator('.accounts .ghost').click();
ok('a failed scan clears outdated results', await row.locator('.account').first().waitFor({ state: 'detached', timeout: 1000 }).then(() => true, () => false));
await context.close();
