import { setup, ok } from '../harness.mjs';
const { context, sw, page, panel, server, chats } = await setup();
const text = (sel) => panel.$eval(sel, (e) => e.textContent.trim());
ok('model shows automatic', (await panel.$eval('#model-picker .dd-text', (i) => i.textContent)) === 'Tự động');
ok('skills chip removed', (await panel.$$('#skills-chip')).length === 0);
ok('model trigger text not selectable', await panel.$eval('#model-picker .dd-trigger', (e) => getComputedStyle(e).userSelect === 'none'));
ok('tools chip empty state', (await text('#tools-chip')) === 'Tắt công cụ');
ok('mic shown when speech API exists', !(await panel.$eval('#mic', (m) => m.hidden)));
ok('effort hidden for API model', await panel.$eval('#effort-picker', (e) => e.hidden));
await panel.click('#model-picker .dd-trigger'); await panel.waitForSelector('.dd-pop:popover-open .dd-opt');
await panel.click('.dd-pop:popover-open .dd-opt:has-text("think")');
await panel.waitForTimeout(300);
{ const o = (await sw.evaluate(() => chrome.storage.local.get('modelOverride'))).modelOverride; ok('override saved', o?.provider === 'ds' && o?.model === 'think'); }
await panel.fill('#prompt', 'Câu hỏi'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
ok('chat uses picked model', chats().at(-1).json.model === 'think');
ok('usage shown on reply', (await panel.$eval('.message.assistant .reply-provider', (b) => b.textContent)).endsWith('↑1.2k ↓34'), await panel.$eval('.message.assistant .reply-provider', (b) => b.textContent));
await panel.fill('#prompt', '/summary'); await panel.press('#prompt', 'Escape'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
ok('skill uses same picked model', chats().at(-1).json.model === 'think');
await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: true }, { id: 'claude', enabled: false }], browserTools: [{ id: 'crest', preset: 'crest', name: 'crest', label: 'Crest', command: '/x', args: [], enabled: true }] }));
await panel.waitForTimeout(400);
ok('tools chip lists enabled tool', (await text('#tools-chip')) === 'Crest');
await panel.click('#tools-chip');
await panel.waitForSelector('#tools-pop:popover-open');
await panel.locator('#tools-pop input[data-tool-id="crest"]').uncheck();
await panel.waitForTimeout(400);
ok('tool toggle writes storage', (await sw.evaluate(() => chrome.storage.local.get('browserTools'))).browserTools[0].enabled === false && (await text('#tools-chip')) === 'Tắt công cụ');
await page.keyboard.press('Escape');
await sw.evaluate(() => chrome.storage.local.set({
  providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: true }, { id: 'claude', enabled: true }],
  cliModels: { chatgpt: [{ id: 'gpt-6-luna', displayName: 'GPT-6 Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }], claude: [{ id: 'sonnet', displayName: 'Sonnet', efforts: ['low', 'high'] }], fetchedAt: Date.now() },
  modelVersions: { 'claude:sonnet': 'claude-sonnet-5-5' },
}));
await panel.waitForTimeout(400);
await panel.click('#model-picker .dd-trigger'); await panel.waitForSelector('.dd-pop:popover-open .dd-opt');

{ const hint = await panel.$eval('.dd-pop:popover-open .dd-opt:has-text("Sonnet")', (o) => o.textContent); ok('claude option shows collected version', hint.includes('claude-sonnet-5-5'), hint); }
await page.keyboard.press('Escape');
await panel.click('#model-picker .dd-trigger'); await panel.waitForSelector('.dd-pop:popover-open .dd-opt');
await panel.click('.dd-pop:popover-open .dd-opt:has-text("gpt-6")');
await panel.waitForTimeout(400);
ok('effort appears for CLI model', !(await panel.$eval('#effort-picker', (e) => e.hidden)));
await panel.click('#effort-picker .dd-trigger');
await panel.waitForSelector('.dd-pop:popover-open .dd-opt');
{ const efforts = await panel.$$eval('.dd-pop:popover-open .dd-opt', (os) => os.map((o) => o.textContent.trim())); ok('effort list follows the model', efforts.join(',') === 'Low,Medium,High,XHigh,Max', efforts.join(',')); }
await page.keyboard.press('Escape');
await sw.evaluate(() => chrome.storage.local.get('cliModels').then(({ cliModels }) => chrome.storage.local.set({ cliModels: { ...cliModels, chatgpt: [...cliModels.chatgpt, { id: 'gpt-x', efforts: ['low', 'high', 'max'], defaultEffort: 'high' }] }, taskModels: { chat: { chatgpt: { model: 'gpt-6-luna', effort: 'medium' } } } })));
await panel.waitForTimeout(400);
await panel.click('#model-picker .dd-trigger'); await panel.waitForSelector('.dd-pop:popover-open .dd-opt');
await panel.click('.dd-pop:popover-open .dd-opt:has-text("gpt-x")');
await panel.waitForTimeout(400);
{ const o = (await sw.evaluate(() => chrome.storage.local.get('modelOverride'))).modelOverride; ok('bar clamps unsupported effort to model default', o?.model === 'gpt-x' && o?.effort === 'high' && (await panel.$eval('#effort-picker', (e) => e.value)) === 'high', JSON.stringify(o)); }
await page.screenshot({ path: 'bar.png' });
await context.close(); server.close();
