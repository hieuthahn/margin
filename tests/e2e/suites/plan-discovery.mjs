import { ok } from '../harness.mjs';
import { launch } from '../subscription-fixture.mjs';

const { context, read, open } = await launch({ reply: { installed: { antigravity: true }, chatgpt: [], claude: [] } });
const before = await read();
const page = await open();
await page.waitForSelector('.onboard-key');
const hint = page.locator('.plan-info[open]');
ok('an installed Antigravity app suggests Google credits without connecting a login', await hint.waitFor({ timeout: 1800 }).then(() => true, () => false) && (await hint.innerText()).includes('Antigravity') && !await page.isVisible('.subscription-offer'));
await page.evaluate(() => {
  globalThis.calls = [];
  chrome.permissions.request = async () => true;
  globalThis.fetch = async (url) => {
    globalThis.calls.push(url);
    return Response.json({}, { status: 401 });
  };
});
await page.fill('.onboard-key', 'opaque-provider-key-without-a-known-prefix');
await page.press('.onboard-key', 'Enter');
await page.waitForSelector('.onboard-status.is-error');
ok('opaque plan credentials require an explicit choice even after a suggestion', await page.evaluate(() => !globalThis.calls.length));
ok('neither operation changes stored providers', JSON.stringify(before) === JSON.stringify(await read()));
await context.close();
