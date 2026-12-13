import { setup, ok, ext } from '../harness.mjs';

const { context, sw, server } = await setup({ storage: { providerChain: [] } });
const open = async (key) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${ext}/panel.html`);
  await page.waitForSelector('.onboard-key');
  await page.evaluate(() => {
    chrome.permissions.request = async () => true;
    globalThis.fetch = async () => new Promise((resolve) => {
      globalThis.reply = () => resolve(Response.json({ data: [{ id: 'gpt-4o-mini' }] }));
    });
  });
  await page.fill('.onboard-key', key);
  await page.press('.onboard-key', 'Enter');
  await page.waitForFunction(() => Boolean(globalThis.reply));
  return page;
};
const pages = await Promise.all(['sk-proj-first', 'sk-proj-second'].map(open));
await Promise.all(pages.map((page) => page.evaluate(() => globalThis.reply())));
await Promise.all(pages.map((page) => page.waitForSelector('#onboard[hidden]', { state: 'attached', timeout: 6000 })));
const saved = await sw.evaluate(() => chrome.storage.local.get(['providers', 'providerChain', 'providerKeys']));
const additions = saved.providers.filter((provider) => provider.preset === 'openai');
ok('two connections keep both keys under their own ids', additions.map((item) => saved.providerKeys[item.id]).sort().join() === 'sk-proj-first,sk-proj-second');
ok('two connections keep both providers enabled exactly once', additions.length === 2 && additions.every((item) => saved.providerChain.filter((step) => step.id === item.id && step.enabled).length === 1));
ok('the old provider and its key survive', saved.providers[0].id === 'ds' && saved.providerKeys.ds === 'k');
await context.close();
server.close();
