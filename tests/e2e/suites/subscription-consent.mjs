import { ok } from '../harness.mjs';
import { launch } from '../subscription-fixture.mjs';

{
  const { context, open, read } = await launch();
  const page = await open('options.html#providers');
  await page.evaluate(() => {
    document.getElementById('showTips').click();
    document.getElementById('options').requestSubmit();
  });
  await page.waitForFunction(() => document.querySelector('.save').disabled);
  const panel = await open();
  const found = await panel.locator('.subscription-offer').waitFor({ timeout: 2000 }).then(() => true, () => false);
  ok('saving an unrelated preference on a new installation cannot authorize CLI accounts', found && !(await read()).providerChain?.some((step) => step.enabled));
  await context.close();
}

{
  const { context, open, read } = await launch({ storage: { providerChain: [] }, reply: 'hang' });
  const page = await open('options.html#providers');
  await page.waitForFunction(() => globalThis.requests.includes('list-accounts'));
  const toggle = page.locator('.provider[data-id="chatgpt"] [data-field="enabled"]');
  ok('an unconfigured provider waits for account discovery before enabling', await toggle.isDisabled() && !(await read()).providerChain.length);
  await context.close();
}

{
  const { context, open, read } = await launch({ storage: { firstAnswerAt: Date.now() - 100000, language: 'English' }, reply: { claude: [], chatgpt: [{ key: '.codex', login: false }] }, device: true });
  const page = await open();
  await page.waitForTimeout(500);
  ok('an existing unsaved native setup with a prior answer stays connected without automatic replacement', await page.isHidden('#onboard') && !(await read()).providerChain);
  await context.close();
}

{
  const { context, open, read } = await launch({ storage: { providerChain: [{ id: 'chatgpt', enabled: true }] } });
  const page = await open('options.html#providers');
  const row = page.locator('.provider[data-id="chatgpt"]');
  await row.locator('[data-action="accounts"]').click();
  await row.locator('.account').first().waitFor();
  const toggle = row.locator('[data-field="enabled"]');
  await toggle.uncheck();
  await toggle.check();
  await page.evaluate(() => {
    document.getElementById('showTips').click();
    document.getElementById('options').requestSubmit();
  });
  await page.waitForFunction(() => document.querySelector('.save').disabled);
  ok('temporarily toggling an existing provider preserves its manual configuration', !(await read()).accountSelection?.chatgpt && await row.locator('.account[data-id=".codex-api"]').count() === 1);
  await context.close();
}

{
  const { context, open, read } = await launch();
  const page = await open();
  await page.waitForSelector('.subscription-offer');
  await page.evaluate(() => { globalThis.reply = 'error'; });
  await page.click('.subscription-offer .onboard-secondary');
  await page.waitForSelector('.onboard-advanced .is-error');
  ok('a failed rescan removes old account choices without writing settings', !(await page.locator('.subscription-profile').count()) && !(await read()).accountSelection);
  await context.close();
}

{
  const { context, open, read } = await launch({ storage: { firstAnswerAt: Date.now(), language: 'English' }, granted: false, device: true });
  const page = await open();
  const offered = await page.waitForSelector('#onboard-builtin-title', { timeout: 1500 }).then(() => true, () => false);
  ok('a lost native permission cannot replace a legacy route with on-device AI', offered && !(await read()).providerChain);
  await context.close();
}
