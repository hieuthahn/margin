import { ok } from '../harness.mjs';
import { launch } from '../subscription-fixture.mjs';

const { context, open, read } = await launch({
  storage: {
    accountOrder: { chatgpt: ['paused@example.test', 'personal@example.test', 'team@example.test'] },
    accountsOff: { chatgpt: ['paused@example.test', 'old@example.test'] },
    language: 'English',
  },
  device: true,
});
const before = await read();
const page = await open();
const offer = page.locator('.subscription-offer');
const found = await offer.waitFor({ timeout: 3000 }).then(() => true, () => false);
ok('a fresh profile offers existing accounts before automatic on-device setup', found);
if (found) {
  const text = await offer.innerText();
  ok('the suggested accounts come first without untranslated labels', await page.locator('.onboard-door').first().evaluate((node) => node.classList.contains('subscription-offer')) && !(await page.locator('#onboard').innerText()).includes('onboard.'));
  ok('local profiles show plans, skip placeholders and API credentials', /Plus/.test(text) && /Team/.test(text) && /Max/.test(text) && !/default|codex-api/.test(text), text);
  ok('the next account skips an exhausted login and an excluded login', (await offer.locator('.subscription-next').first().textContent()).includes('team@example.test'));
  ok('no connection or new grants before confirmation', JSON.stringify(before) === JSON.stringify(await read()) && await page.evaluate(() => !globalThis.grants));
  const selected = offer.locator('input:checked');
  ok('keeps a paused account off', await selected.count() === 3 && !await offer.locator('input[value="paused@example.test"]').isChecked());
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'subscriptions-light.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(250);
  await page.screenshot({ path: 'subscriptions-dark.png' });
  const button = offer.locator('.onboard-primary');
  const heights = await page.locator('.onboard-key, .subscription-offer button').evaluateAll((nodes) => nodes.map((node) => node.offsetHeight));
  ok('subscription controls match the key input height', heights.length >= 3 && heights.every((value) => value === heights[0]), heights);
  for (const box of await offer.locator('input').all()) await box.uncheck();
  ok('empty selection cannot connect', await button.isDisabled());
  await page.screenshot({ path: 'subscriptions-empty-dark.png' });
  await offer.locator('input[value="team@example.test"]').check();
  await offer.locator('input[value="work@example.test"]').check();
  await button.click();
  await page.waitForSelector('#onboard[hidden]', { state: 'attached', timeout: 3500 });
  const after = await read();
  ok('enables both selected services in order', after.providerChain.filter((step) => step.enabled).map((step) => step.id).join() === 'chatgpt,claude');
  ok('preserves account priority and excludes unchecked and non-login profiles', JSON.stringify(after.accountOrder) === JSON.stringify(before.accountOrder) && ['default', '.codex-api', 'paused@example.test', 'personal@example.test', 'old@example.test'].every((key) => after.accountsOff.chatgpt.includes(key)) && !after.accountsOff.chatgpt.includes('team@example.test'));
  ok('the composer is available', !await page.locator('#composer').evaluate((el) => el.inert));
}
await context.close();
