import { ok } from '../harness.mjs';
import { launch, profiles } from '../subscription-fixture.mjs';

const { context, sw, open, read } = await launch({ reply: 'hang' });
const page = await open();
await page.waitForSelector('.onboard-key', { timeout: 1500 });
await page.fill('.onboard-key', 'draft');
await page.click('.onboard-advanced summary');
const timedOut = await page.locator('.onboard-advanced .is-error').waitFor({ timeout: 5500 }).then(() => true, () => false);
ok('an unresponsive host cannot block the API form or hang discovery', timedOut && await page.inputValue('.onboard-key') === 'draft' && !(await read()).providerChain);
if (timedOut) {
  await page.evaluate((reply) => { globalThis.reply = reply; }, profiles);
  await page.click('.onboard-advanced .onboard-secondary');
  await page.waitForSelector('.subscription-offer');
  await sw.evaluate(() => chrome.storage.local.set({ accountsOff: { chatgpt: ['team@example.test'] } }));
  const saved = await read();
  await page.click('.subscription-offer .onboard-primary');
  await page.waitForSelector('.subscription-offer .is-error', { timeout: 2000 });
  ok('a simultaneous account edit cannot be overwritten by an earlier suggestion', JSON.stringify(saved) === JSON.stringify(await read()));
  await page.click('.subscription-offer .onboard-secondary');
  await page.waitForSelector('.subscription-offer .onboard-secondary:enabled');
  ok('rescan respects an exclusion made in another tab', !await page.locator('input[value="team@example.test"]').isChecked());
}
await context.close();
