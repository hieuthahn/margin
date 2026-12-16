import { setup, ok, ext } from '../harness.mjs';

const { context, sw, server } = await setup();
await sw.evaluate(async () => {
  await chrome.storage.local.remove(['providers', 'providerChain', 'providerKeys']);
  await chrome.storage.local.set({ language: 'English', uiLanguage: 'en' });
});
await context.addInitScript(() => {
  globalThis.LanguageModel = {
    availability: async () => 'available',
    create () { throw Error('must not download or start a session'); },
  };
});
const open = async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${ext}/panel.html`);
  await page.waitForSelector('.preset');
  return page;
};
const page = await open();
const chain = () => sw.evaluate(async () => (await chrome.storage.local.get('providerChain')).providerChain);
const builtinEnabled = async () => {
  const [first] = (await chain()) ?? [];
  return first?.id === 'builtin' && first.enabled;
};
for (let attempt = 0; attempt < 200 && !(await builtinEnabled()); attempt++) await page.waitForTimeout(50);
const ready = (await chain())?.[0]?.id === 'builtin';
await page.waitForSelector('#onboard', { state: 'hidden', timeout: 10000 }).catch(() => {});
ok('a fresh install selects an already available model in a supported language', ready && (await chain())[0].enabled && await page.isHidden('#onboard'));
await page.close();
await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'builtin', enabled: false }] }));
const off = await open();
await off.waitForSelector('.onboard-key');
ok('a previously disabled model stays off', !(await chain())[0].enabled);
await off.close();
await sw.evaluate(async () => {
  await chrome.storage.local.remove('providerChain');
  await chrome.storage.local.set({ language: 'Tiếng Việt' });
});
const vietnamese = await open();
await vietnamese.waitForSelector('.onboard-warn');
ok('an unsupported language requires an explicit choice', !(await chain()));
await vietnamese.close();
await context.addInitScript(() => {
  globalThis.LanguageModel = { availability: () => new Promise(() => {}) };
});
const slow = await open();
ok('a stalled device probe cannot block key entry', await slow.waitForSelector('.onboard-key', { timeout: 1000 }).then(() => true, () => false));
await context.close();
server.close();
