import { setup, ok, ext } from '../harness.mjs';

const { context, sw, server } = await setup({ storage: { providerChain: [] } });
const read = () => sw.evaluate(() => chrome.storage.local.get(['providerKeys', 'providers', 'providerChain', 'modelOverride']));
const before = await read();
for (const failure of ['denied', 'write', 'empty', 'ambiguous']) {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${ext}/panel.html`);
  await panel.waitForSelector('.onboard-key');
  await panel.evaluate((failure) => {
    globalThis.calls = 0;
    chrome.permissions.request = async () => failure !== 'denied';
    const set = chrome.storage.local.set.bind(chrome.storage.local);
    chrome.storage.local.set = (items) => {
      if (failure === 'write' && items.providers) throw Error('storage unavailable');
      return set(items);
    };
    globalThis.fetch = async () => {
      globalThis.calls++;
      return Response.json({ data: failure === 'empty' ? [] : [{ id: 'm-a' }] });
    };
  }, failure);
  if (failure !== 'ambiguous') {
    await panel.click('#onboard-provider .dd-trigger');
    await panel.locator('#onboard-provider .dd-opt').filter({ hasText: 'Gemini' }).click();
  }
  await panel.fill('.onboard-key', failure === 'ambiguous' ? 'sk-ambiguous' : 'fixture');
  await panel.press('.onboard-key', 'Enter');
  await panel.waitForFunction(() => document.querySelector('.onboard-key[aria-invalid=true]') || document.getElementById('onboard').hidden);
  const calls = await panel.evaluate(() => globalThis.calls);
  ok(`${failure} keeps setup open with an error`, await panel.isVisible('.onboard-status.is-error'));
  ok(`${failure} leaves keys and providers unchanged`, JSON.stringify(await read()) === JSON.stringify(before));
  if (failure === 'write' || failure === 'empty') ok(failure + ' reached the provider', calls === 1);
  if (failure === 'denied' || failure === 'ambiguous') ok(`${failure} sends no credentials`, calls === 0, calls);
  await panel.close();
  await sw.evaluate((snapshot) => chrome.storage.local.set(snapshot), before);
}
await context.close();
server.close();
