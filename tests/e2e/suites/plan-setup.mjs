import { ok } from '../harness.mjs';
import { launch } from '../subscription-fixture.mjs';

const { context, read } = await launch({ granted: false });
const before = await read();
async function visit (url) {
  const page = await context.newPage();
  await page.addInitScript((url) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (params) => params.active ? [{ url }] : query(params);
    globalThis.fetch = async () => { throw Error('Unexpected request'); };
  }, url);
  await page.goto(await context.serviceWorkers()[0].evaluate(() => chrome.runtime.getURL('panel.html')));
  await page.waitForSelector('.onboard-key');
  return page;
}
const page = await visit('https://gemini.google.com/app/private');
const link = page.locator('.plan-credits');
const ready = await link.waitFor({ timeout: 2000 }).then(() => true, () => false);
ok('Gemini offers Google AI credits', ready);
if (ready) {
  ok('opens the claim flow without access to the conversation', (await link.getAttribute('href')) === 'https://aistudio.google.com/learn/claim-google-ai-plan-credits-in-ai-studio' && !(await page.innerText('#onboard')).includes('private'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(350);
  await page.screenshot({ path: 'plans-light.png' });
  for (const [value, target] of [['POE_API_KEY=test', 'poe'], ['VENICE_API_KEY=test', 'venice'], ['AQ.token', 'gemini']]) {
    await page.fill('.onboard-key', value);
    ok('detects ' + target, await page.evaluate((target) => document.querySelector('#onboard-provider').value === target && !globalThis.grants, target));
  }
  const fake = await visit('https://poe.com.example.test/login');
  ok('lookalike hosts get no suggestion', !await fake.isVisible('.plan-suggestion'));
  const poe = await visit('https://poe.com/private');
  await poe.waitForSelector('.plan-suggestion', { timeout: 2500 });
  ok('seeing Poe leaves the destination and permissions alone', await poe.evaluate(() => !globalThis.grants && document.querySelector('#onboard-provider').value === 'gemini'));
  await poe.click('.plan-suggestion');
  ok('Poe shortcut explicitly selects its own key page', (await poe.getAttribute('.onboard-link', 'href')) === 'https://poe.com/api/keys');
  ok('suggestions leave storage alone', JSON.stringify(await read()) === JSON.stringify(before));
}
await context.close();
