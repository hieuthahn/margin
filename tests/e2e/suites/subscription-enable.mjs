import { ok } from '../harness.mjs';
import { launch, profiles } from '../subscription-fixture.mjs';

const provider = '.provider[data-id="chatgpt"]';
const service = '[data-field="enabled"]';
const scan = '.accounts .ghost';
const old = { chatgpt: [{ key: 'default', label: 'default' }], claude: [] };
const missing = { chatgpt: profiles.chatgpt.slice(0, 2), claude: profiles.claude };

for (const [name, setup] of [
  ['denied', { granted: false }],
  ['failed', { reply: 'error' }],
  ['old host', { reply: old }],
  ['no login', { reply: missing }],
]) {
  const { context, open, read } = await launch(setup);
  const page = await open('options.html#providers');
  const row = page.locator(provider);
  await row.locator('[data-action="accounts"]').click();
  await row.locator(scan + ':enabled').waitFor();
  const toggle = row.locator(service);
  ok(name + ' prevents activation', await toggle.isDisabled() && !await toggle.isChecked());
  if (name === 'failed') {
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await row.screenshot({ path: 'subscription-blocked-' + colorScheme + '.png' });
    }
  }
  await toggle.evaluate((input) => {
    input.checked = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('showTips').click();
    document.getElementById('options').requestSubmit();
  });
  await page.waitForFunction(() => document.querySelector('.save').disabled || document.querySelector('#status.is-error'));
  const saved = await read();
  ok(name + ' cannot persist unrestricted routing via a late input event', !saved.providerChain?.some((step) => step.enabled) && !saved.accountSelection?.chatgpt, saved.providerChain);
  if (name === 'denied') {
    await page.evaluate(() => { globalThis.allowed = true; });
    await row.locator(scan).click();
    await row.locator('.account').first().waitFor();
    ok('permission enables selection without enabling the service', await toggle.isEnabled() && !await toggle.isChecked());
  }
  await context.close();
}

{
  const { context, open, read } = await launch({ storage: { accountsOff: { chatgpt: profiles.chatgpt.map(({ key }) => key) } } });
  const page = await open('options.html#providers');
  const row = page.locator(provider);
  await row.locator('[data-action="accounts"]').click();
  const first = row.locator('.account input').first();
  await first.waitFor();
  const toggle = row.locator(service);
  ok('an empty selection keeps the service off', await toggle.isDisabled());
  await first.check();
  ok('checking an account unlocks its provider', await toggle.isEnabled());
  if (await toggle.isEnabled()) {
    await toggle.check();
    await page.evaluate((reply) => { globalThis.reply = reply; }, missing);
    await row.locator(scan).click();
    await row.locator(scan + ':enabled').waitFor();
    const before = await read();
    await page.evaluate(() => document.getElementById('options').requestSubmit());
    await page.waitForFunction(() => document.querySelector('.save').disabled || document.querySelector('#status.is-error'));
    ok('no partial save if the last selected login vanishes before confirmation', JSON.stringify(before) === JSON.stringify(await read()));
  }
  await context.close();
}

{
  const { context, open } = await launch({ granted: false, storage: { providerChain: [{ id: 'chatgpt', enabled: true }] } });
  const page = await open('options.html#providers');
  const row = page.locator(provider);
  const toggle = row.locator(service);
  await toggle.uncheck();
  await page.click('button.save');
  await page.waitForFunction(() => document.querySelector('.save').disabled);
  const beforeReload = await toggle.isDisabled();
  await page.reload();
  await row.locator('[data-action="accounts"]').click();
  await row.locator(scan + ':enabled').waitFor();
  ok('saving a legacy provider as off requires a new selection before and after reload', beforeReload && await toggle.isDisabled());
  await context.close();
}

{
  const { context, open, read } = await launch();
  const page = await open('options.html#providers');
  const row = page.locator(provider);
  await row.locator('[data-action="accounts"]').click();
  await row.locator('.account').first().waitFor();
  await row.locator(service).check();
  await page.evaluate(() => { globalThis.reply = 'hang'; });
  const before = await read();
  await row.locator(scan).click();
  await page.click('button.save');
  const message = await page.locator('#status').innerText();
  ok('save during discovery asks to wait and leaves storage unchanged', /wait|chờ/i.test(message) && JSON.stringify(before) === JSON.stringify(await read()), message);
  await context.close();
}

{
  const storage = { providerChain: [{ id: 'chatgpt', enabled: true }], accountSelection: { chatgpt: ['team@example.test'] } };
  const { context, open, read } = await launch({ storage, reply: 'error' });
  const page = await open('options.html#providers');
  const row = page.locator(provider);
  await row.locator('[data-action="accounts"]').click();
  await row.locator(scan + ':enabled').waitFor();
  const toggle = row.locator(service);
  await toggle.uncheck();
  if (await toggle.isEnabled()) await toggle.check();
  await page.evaluate(() => {
    document.getElementById('showTips').click();
    document.getElementById('options').requestSubmit();
  });
  await page.waitForFunction(() => document.querySelector('.save').disabled);
  const saved = await read();
  ok('undoing an unsaved toggle after scan failure keeps the existing restricted login', saved.providerChain.find(({ id }) => id === 'chatgpt')?.enabled && saved.accountSelection?.chatgpt?.join() === 'team@example.test', saved);
  await context.close();
}

for (const original of [undefined, ['team@example.test', 'offline@example.test']]) {
  const storage = original ? { accountSelection: { chatgpt: original } } : {};
  const { context, open, read } = await launch({ storage });
  const page = await open('options.html#providers');
  const row = page.locator(provider);
  await row.locator('[data-action="accounts"]').click();
  await row.locator('.account').first().waitFor();
  const toggle = row.locator(service);
  await toggle.check();
  await toggle.uncheck();
  ok('canceling activation restores the clean form', await page.locator('button.save').isDisabled(), original);
  await page.evaluate(() => {
    document.getElementById('showTips').click();
    document.getElementById('options').requestSubmit();
  });
  await page.waitForFunction(() => document.querySelector('.save').disabled);
  const saved = await read();
  ok('an unrelated save preserves the exact prior account choice after undo', !saved.providerChain.some(({ enabled }) => enabled) && JSON.stringify(saved.accountSelection?.chatgpt) === JSON.stringify(original), saved.accountSelection);
  await context.close();
}
