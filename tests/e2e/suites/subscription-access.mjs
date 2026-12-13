import { ok } from '../harness.mjs';
import { launch, profiles } from '../subscription-fixture.mjs';

const { context, open, read } = await launch({ granted: false, storage: { providerChain: [], providerKeys: { keep: 'value' } } });
const before = await read();
const page = await open();
await page.waitForSelector('.onboard-key');
await page.fill('.onboard-key', 'unfinished');
ok('no automatic prompt or account scan without the grant', await page.evaluate(() => !globalThis.grants && !globalThis.requests.includes('list-accounts')));
await page.click('.onboard-advanced summary');
const scan = page.locator('.onboard-advanced .onboard-secondary');
await scan.click();
await page.waitForSelector('.onboard-advanced .is-error', { timeout: 2000 });
ok('a refused grant preserves state', JSON.stringify(before) === JSON.stringify(await read()) && !await page.locator('.subscription-offer').count());
await page.evaluate(() => { globalThis.allowed = true; globalThis.reply = { chatgpt: [{ key: 'default', label: 'default' }], claude: [] }; });
await scan.click();
await page.waitForTimeout(250);
ok('a responding host without a login never reports connected', await page.isVisible('.onboard-key') && !await page.locator('.subscription-offer').count() && JSON.stringify(before) === JSON.stringify(await read()));
ok('older hosts prompt for an update instead of claiming the user is signed out', /cập nhật cầu nối|update the native host/i.test(await page.locator('.onboard-advanced').innerText()));
if (await scan.isVisible()) {
  await page.evaluate((reply) => { globalThis.reply = { claude: reply.claude, chatgpt: [] }; }, profiles);
  await scan.click();
  const offer = page.locator('.subscription-offer');
  const found = await offer.waitFor({ timeout: 2000 }).then(() => true, () => false);
  ok('retry offers a single Claude login without losing a draft key', found && await page.inputValue('.onboard-key') === 'unfinished');
  if (found) {
    await offer.locator('input').check();
    await page.evaluate(() => { globalThis.reply = { claude: [], chatgpt: [] }; });
    await offer.locator('.onboard-primary').click();
    await page.waitForSelector('.subscription-offer .is-error', { timeout: 2000 });
    ok('a login removed between discovery and confirmation cannot connect', JSON.stringify(before) === JSON.stringify(await read()));
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(250);
    await page.screenshot({ path: 'subscriptions-error-dark.png' });
    await page.evaluate((reply) => { globalThis.reply = { claude: reply.claude, chatgpt: [] }; }, profiles);
    await offer.locator('.onboard-primary').click();
    await page.waitForSelector('#onboard[hidden]', { state: 'attached', timeout: 3500 });
    const saved = await read();
    ok('only the confirmed provider is enabled, API keys are untouched', saved.providerChain.filter((step) => step.enabled).map((step) => step.id).join() === 'claude' && saved.providerKeys.keep === 'value');
  }
}
await context.close();
