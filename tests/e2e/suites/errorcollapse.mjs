import { setup, ok } from '../harness.mjs';
const { context, sw, panel, server } = await setup({ model: 'limited' });
await panel.click('.shortcut-dismiss').catch(() => {});
await sw.evaluate(async () => {
  const { providers } = await chrome.storage.local.get('providers');
  providers.push({ ...providers[0], id: 'ds2', label: 'DeepSeek B' });
  await chrome.storage.local.set({ providers, providerKeys: { ds: 'k', ds2: 'k' }, providerChain: [{ id: 'ds', enabled: true }, { id: 'ds2', enabled: true }] });
});
const thread = () => panel.$$eval('#thread > .message', (items) => items.map((i) => ({ kind: i.classList.contains('error') ? 'error' : i.classList.contains('is-fallback') ? 'fallback' : [...i.classList].find((c) => ['user', 'assistant', 'meta'].includes(c)), text: i.dataset.text ?? '', count: i.querySelector('.error-count')?.hidden === false ? i.querySelector('.error-count').textContent : '' })));
const cards = async () => (await thread()).filter((i) => i.kind === 'error');
const kinds = async () => (await thread()).map((i) => i.kind).join(',');
const settled = (wanted, badge = '') => panel.waitForFunction(([n, text]) => document.querySelectorAll('.message.error').length === n && !document.querySelector('.message.error.is-retrying, .message.assistant') && (!text || document.querySelector('.message.error:last-of-type .error-count')?.textContent === text), [wanted, badge], { timeout: 15000 });
const retryLast = () => panel.locator('.message.error').last().locator('.error-retry').click();

await panel.fill('#prompt', 'xin chào'); await panel.press('#prompt', 'Enter');
await settled(1);
let list = await cards();
ok('first failure shows one card after the fallback note', list.length === 1 && (await kinds()) === 'user,fallback,error', await kinds());
await retryLast();
await settled(1, '×2');
list = await cards();
ok('same error after a fallback note collapses into one card with ×2', list.length === 1 && list[0].count === '×2', JSON.stringify(list));
ok('the fallback note between the two errors is gone and the card is last', (await kinds()) === 'user,fallback,error', await kinds());
await retryLast();
await settled(1, '×3');
list = await cards();
ok('another retry keeps one card and counts ×3', list.length === 1 && list[0].count === '×3' && (await kinds()) === 'user,fallback,error', JSON.stringify(list));
ok('the collapsed card keeps its retry button', await panel.$eval('.message.error .error-retry', (b) => !b.disabled && !b.hidden));

await panel.fill('#prompt', 'câu mới'); await panel.press('#prompt', 'Enter');
await settled(2);
list = await cards();
ok('same error after a new user message stays a separate card', list.length === 2 && list[0].count === '×3' && list[1].count === '' && list[0].text === list[1].text && (await kinds()) === 'user,fallback,error,user,fallback,error', `${JSON.stringify(list)} ${await kinds()}`);

await sw.evaluate(async () => { const { providers } = await chrome.storage.local.get('providers'); providers[1].defaultModel = 'busy'; await chrome.storage.local.set({ providers }); });
await retryLast();
await settled(3);
list = await cards();
ok('a different error text stays a separate card', list.length === 3 && list[2].text !== list[1].text && list[2].count === '', JSON.stringify(list));
await context.close(); server.close();
