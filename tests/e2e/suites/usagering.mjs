import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { repoDir } from '../paths.mjs';
import { ext, ok, setup } from '../harness.mjs';

const root = mkdtempSync(join(tmpdir(), 'margin-usagering-'));
process.once('exit', () => rmSync(root, { recursive: true, force: true }));
const home = join(root, 'home');
const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};
writeJson(join(home, '.claude.json'), { oauthAccount: { emailAddress: 'me@x' } });
writeJson(join(home, '.claude-team', '.claude.json'), { oauthAccount: { emailAddress: 'bartholomew.fitzgerald@northwind-industries-holdings.example.com' } });
writeJson(join(home, 'Library/Application Support/Margin/sessions/accounts.json'), { usage: {
  'claude|me@x': { used: 0.95, resetsAt: Date.now() + 3600_000 },
  'claude|bartholomew.fitzgerald@northwind-industries-holdings.example.com': { used: 0.43, resetsAt: Date.now() + 7200_000 },
}, owners: {} });
const profile = join(root, 'profile');
const wrapper = join(root, 'margin-host');
writeFileSync(wrapper, ['#!/bin/bash', `export HOME=${JSON.stringify(home)}`, `export MARGIN_ACCOUNTS_HOME=${JSON.stringify(home)}`, `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(repoDir, 'native-host/host.mjs'))}`, ''].join('\n'));
chmodSync(wrapper, 0o755);
writeJson(join(profile, 'NativeMessagingHosts/dev.margin.host.json'), { name: 'dev.margin.host', description: 'Margin e2e', path: wrapper, type: 'stdio', allowed_origins: [`chrome-extension://${ext}/`] });

const hits = [];
const billing = createServer((req, res) => {
  res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json' });
  if (req.method !== 'OPTIONS') {
    hits.push({ url: req.url, auth: req.headers.authorization ?? '' });
  }
  res.end(req.method === 'OPTIONS' ? '' : JSON.stringify(req.url.endsWith('/api/v1/key') ? { data: { limit: null, limit_remaining: null, usage: 1.5 } } : { is_available: true, balance_infos: [{ currency: 'USD', total_balance: '12.40' }] }));
});
await new Promise((resolve) => billing.listen(0, '127.0.0.1', resolve));
const billingBase = `http://127.0.0.1:${billing.address().port}`;

const { context, sw, page, panel, server, port } = await setup({ userDataDir: profile, storage: {
  barExpanded: true,
  providerChain: [{ id: 'claude', enabled: true }, { id: 'ds', enabled: true }, { id: 'bal', enabled: true }, { id: 'or', enabled: true }, { id: 'chatgpt', enabled: true }],
  accountOrder: { claude: ['me@x'] },
} });
await sw.evaluate(({ base, billingBase }) => chrome.storage.local.set({
  providers: [
    { id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: ['m-a'] },
    { id: 'bal', preset: 'deepseek', label: 'DeepSeek billing', baseUrl: billingBase, defaultModel: 'm-a', models: ['m-a', 'think'], modelDetails: { think: { efforts: ['low', 'high'] } } },
    { id: 'or', preset: 'openrouter', label: 'OpenRouter', baseUrl: `${billingBase}/api/v1`, defaultModel: 'm-a', models: ['m-a'] },
  ],
  providerKeys: { ds: 'k', bal: 'k', or: 'k' },
}), { base: `http://127.0.0.1:${port}/v1`, billingBase });
const frame = await page.$('#crest');
const widen = (width) => frame.evaluate((element, value) => { element.style.width = `${value}px`; }, width);
await widen(640);
const chip = () => panel.$eval('#usage', (element) => ({ shown: !element.hidden && element.getBoundingClientRect().width > 0, text: element.textContent.trim(), label: element.getAttribute('aria-label') ?? '', ring: getComputedStyle(element.querySelector('.usage-ring') ?? element).display !== 'none' && Boolean(element.querySelector('.usage-ring')), spent: element.classList.contains('is-spent') }));
const pick = (value) => sw.evaluate((override) => chrome.storage.local.set({ modelOverride: override }), value);
const waitText = (pattern) => panel.waitForFunction((source) => new RegExp(source).test(document.getElementById('usage').textContent), pattern.source, { timeout: 8000 }).catch(() => {});

await waitText(/%/);
const plan = await chip();
ok('the ring shows the account the next turn would use, past a spent one', plan.shown && plan.ring && plan.text === '43%', JSON.stringify(plan));
ok('the ring names that account for screen readers', plan.label.includes('bartholomew.fitzgerald@northwind-industries-holdings.example.com') && plan.label.includes('43%'), plan.label);
ok('the ring is not marked spent at 43%', !plan.spent);
await panel.click('#usage');
await panel.waitForSelector('#usage-pop:popover-open', { timeout: 3000 }).catch(() => {});
const rows = await panel.$$eval('#usage-pop .usage-account', (items) => items.map((item) => ({ text: item.textContent, next: item.getAttribute('aria-current') === 'true', fill: item.querySelector('.usage-meter-fill')?.style.inlineSize ?? '' })));
ok('the popover lists every account in the saved order', rows.length === 2 && rows[0].text.includes('me@x') && rows[1].text.includes('bartholomew'), JSON.stringify(rows));
ok('each account shows its use and reset time', /95%/.test(rows[0]?.text) && /43%/.test(rows[1]?.text) && rows.every((row) => /đặt lại lúc \d{1,2}:\d{2}/.test(row.text)), JSON.stringify(rows));
ok('the meter fills by the share used', rows[0]?.fill === '95%' && rows[1]?.fill === '43%', JSON.stringify(rows));
ok('the popover marks the account the next turn uses', !rows[0]?.next && rows[1]?.next, JSON.stringify(rows));
const popBox = await panel.$eval('#usage-pop', (element) => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: innerWidth }; });
ok('the popover stays inside the panel', popBox.left >= 0 && popBox.right <= popBox.width, JSON.stringify(popBox));
await panel.waitForTimeout(250);
await frame.screenshot({ path: 'usagering-plan.png' });
await page.emulateMedia({ colorScheme: 'dark' });
await panel.waitForTimeout(150);
await frame.screenshot({ path: 'usagering-plan-dark.png' });
await page.emulateMedia({ colorScheme: 'light' });
await page.keyboard.press('Escape');

await pick({ provider: 'chatgpt', model: 'gpt-5.5' });
await panel.waitForFunction(() => document.getElementById('usage').hidden, null, { timeout: 8000 }).catch(() => {});
ok('nothing shows when the provider has no reading and the chat has no tokens', !(await chip()).shown, JSON.stringify(await chip()));
await pick({ provider: 'ds', model: 'm-a' });
await panel.waitForFunction(() => document.getElementById('usage').hidden && document.getElementById('effort-picker').hidden, null, { timeout: 8000 }).catch(() => {});
ok('an API key with no balance reading shows nothing before the first reply', !(await chip()).shown, JSON.stringify(await chip()));
ok('the More toggle does not count an empty usage chip', await panel.$eval('#more-chip', (element) => element.hidden));

await pick({ provider: 'bal', model: 'm-a' });
await waitText(/12,40/);
const balance = await chip();
ok('an API key shows the balance it has left', balance.shown && !balance.ring && /^12,40\sUS\$$/.test(balance.text), JSON.stringify(balance));
await pick({ provider: 'bal', model: 'think' });
await panel.waitForFunction(() => !document.getElementById('more-chip').hidden, null, { timeout: 5000 }).catch(() => {});
await panel.click('#more-chip');
await panel.waitForFunction(() => document.querySelector('.composer').classList.contains('is-compact'), null, { timeout: 3000 }).catch(() => {});
const compact = { ...await chip(), collapsed: await panel.$eval('.composer', (element) => element.classList.contains('is-compact')) };
ok('a collapsed bar keeps the usage chip in view', compact.collapsed && compact.shown && /12,40/.test(compact.text), JSON.stringify(compact));
ok('the More toggle no longer names usage', !/usage|mức dùng/i.test(await panel.$eval('#more-chip', (element) => element.getAttribute('aria-label') ?? '')));
await frame.screenshot({ path: 'usagering-compact.png' });
await page.emulateMedia({ colorScheme: 'dark' });
await panel.waitForTimeout(150);
await frame.screenshot({ path: 'usagering-compact-dark.png' });
await page.emulateMedia({ colorScheme: 'light' });
await panel.click('#more-chip');
await pick({ provider: 'bal', model: 'm-a' });
await panel.waitForFunction(() => document.getElementById('more-chip').hidden && /12,40/.test(document.getElementById('usage').textContent), null, { timeout: 5000 }).catch(() => {});
await new Promise((resolve) => setTimeout(resolve, 400));
const hitsBeforeKey = hits.length;
await sw.evaluate(() => chrome.storage.local.set({ providerKeys: { ds: 'k', bal: 'k2', or: 'k' } }));
await new Promise((resolve) => setTimeout(resolve, 800));
ok('a new key for the provider in use reads the balance again with that key', hits.slice(hitsBeforeKey).some((hit) => hit.auth === 'Bearer k2'), JSON.stringify(hits));
await pick({ provider: 'or', model: 'm-a' });
await waitText(/1,50/);
const uncapped = await chip();
ok('a key with no cap shows what it spent, saying so', uncapped.shown && /^Đã dùng 1,50\sUS\$$/.test(uncapped.text), JSON.stringify(uncapped));

await pick({ provider: 'ds', model: 'm-a' });
await panel.fill('#prompt', 'Câu hỏi');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
await waitText(/↑/);
ok('a provider with no balance falls back to the reply tokens', (await chip()).text === '↑1.2k ↓34', JSON.stringify(await chip()));
await panel.click('#usage');
await panel.waitForSelector('#usage-pop:popover-open', { timeout: 3000 }).catch(() => {});
const tokens = await panel.$eval('#usage-pop', (element) => element.textContent);
ok('the popover counts the chat tokens', /1\.234/.test(tokens) && /34/.test(tokens), tokens);
ok('the popover has no plan section for an API provider', await panel.$$eval('#usage-pop .usage-account', (items) => items.length) === 0);
await page.keyboard.press('Escape');

await pick({ provider: 'bal', model: 'm-a' });
await waitText(/12,40/);
await panel.click('#usage');
await panel.waitForSelector('#usage-pop:popover-open', { timeout: 3000 }).catch(() => {});
const both = await panel.$eval('#usage-pop', (element) => element.textContent);
ok('the popover shows the balance and the chat tokens together', /Còn 12,40/.test(both) && /1\.234/.test(both), both);
await panel.waitForTimeout(250);
await frame.screenshot({ path: 'usagering-balance.png' });
await page.keyboard.press('Escape');
await pick({ provider: 'ds', model: 'm-a' });
await waitText(/↑/);
await panel.click('#new-chat');
await panel.waitForFunction(() => document.getElementById('usage').hidden, null, { timeout: 5000 }).catch(() => {});
ok('a new chat drops the tokens of the one before', !(await chip()).shown, JSON.stringify(await chip()));

await pick(null);
await sw.evaluate(() => chrome.storage.local.set({ accountsOff: { claude: ['bartholomew.fitzgerald@northwind-industries-holdings.example.com'] } }));
await waitText(/95%/);
const spent = await chip();
ok('with every account spent the ring shows the one that resets first, marked spent', spent.text === '95%' && spent.spent && spent.label.includes('me@x'), JSON.stringify(spent));
await sw.evaluate(() => chrome.storage.local.set({ accountsOff: {} }));
await waitText(/43%/);
await widen(300);
await panel.waitForFunction(() => innerWidth <= 300, null, { timeout: 5000 }).catch(() => {});
await panel.waitForTimeout(100);
const narrow = await panel.$eval('#usage', (element) => { const rect = element.getBoundingClientRect(); const bar = element.closest('.composer-tools').getBoundingClientRect(); return { shown: rect.width > 0, inside: rect.right <= bar.right + 0.5, label: getComputedStyle(element.querySelector('.usage-text')).display }; });
ok('a narrow panel keeps the ring and drops its number', narrow.shown && narrow.inside && narrow.label === 'none', JSON.stringify(narrow));
await pick({ provider: 'bal', model: 'm-a' });
await waitText(/12,40/);
const narrowBalance = await panel.$eval('#usage', (element) => ({ width: element.getBoundingClientRect().width, text: getComputedStyle(element.querySelector('.usage-text')).display }));
ok('a narrow panel keeps a balance chip as an icon', narrowBalance.width > 0 && narrowBalance.width <= 28 && narrowBalance.text === 'none', JSON.stringify(narrowBalance));
await page.emulateMedia({ colorScheme: 'dark' });
await panel.waitForTimeout(150);
await frame.screenshot({ path: 'usagering-narrow-dark.png' });

await context.close();
server.close();

const hostless = await setup({ storage: { barExpanded: true, providerChain: [{ id: 'claude', enabled: true }, { id: 'bal', enabled: true }] } });
await hostless.sw.evaluate((baseUrl) => chrome.storage.local.set({ providers: [{ id: 'bal', preset: 'deepseek', label: 'DeepSeek billing', baseUrl, defaultModel: 'm-a', models: ['m-a'] }], providerKeys: { bal: 'k' } }), billingBase);
await hostless.page.$eval('#crest', (element) => { element.style.width = '640px'; });
await hostless.panel.waitForFunction(() => /12,40/.test(document.getElementById('usage').textContent), null, { timeout: 8000 }).catch(() => {});
ok('without the native host the chip reads the provider the turn falls to', /12,40/.test(await hostless.panel.$eval('#usage', (element) => element.textContent)), await hostless.panel.$eval('#usage', (element) => element.outerHTML.slice(0, 200)));
await hostless.context.close();
hostless.server.close();
billing.close();
