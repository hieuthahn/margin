import { setup, ok, ext } from '../harness.mjs';

const { context, sw, server } = await setup({ storage: { providerChain: [] } });
const read = () => sw.evaluate(() => chrome.storage.local.get(['providerChain', 'providerKeys', 'providers']));
const before = await read();
const page = await context.newPage();
await page.addInitScript(() => {
  const availability = new Promise((resolve) => { globalThis.ready = resolve; });
  globalThis.LanguageModel = { availability: () => availability };
});
await page.goto(`chrome-extension://${ext}/panel.html`);
await page.waitForSelector('.onboard-key');
await page.evaluate(() => {
  chrome.permissions.request = async () => true;
  globalThis.calls = 0;
  globalThis.fetch = async () => {
    globalThis.calls++;
    throw Error('unexpected request');
  };
});
for (const key of ['"sk-ambiguous"', 'KEY=sk-ambiguous', 'GEMINI_API_KEY=sk-ambiguous']) {
  await page.fill('.onboard-key', key);
  await page.press('.onboard-key', 'Enter');
  await page.waitForSelector('.onboard-status.is-error');
  ok('ambiguous input stays local for ' + key, await page.evaluate(() => !globalThis.calls));
}
await page.evaluate(() => {
  globalThis.fetch = () => new Promise((resolve) => {
    globalThis.rejectKey = () => resolve(Response.json({}, { status: 401 }));
  });
});
await page.fill('.onboard-key', 'sk-ant-fixture');
await page.press('.onboard-key', 'Enter');
await page.waitForFunction(() => globalThis.rejectKey);
await page.evaluate(() => globalThis.ready('downloadable'));
await page.evaluate(() => globalThis.rejectKey());
await page.waitForSelector('.onboard-status.is-error');
ok('a local model found during a refused connection is still offered', await page.waitForSelector('#onboard-builtin-title', { timeout: 1200 }).then(() => true, () => false));
ok('failed setup keeps settings intact', JSON.stringify(before) === JSON.stringify(await read()));
await context.close();
server.close();
