import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium, chromePath, allSitesDir, repoDir } from '../paths.mjs';
import { ext, ok, panelUrl } from '../harness.mjs';

const root = mkdtempSync(join(tmpdir(), 'margin-accountsui-'));
process.once('exit', () => rmSync(root, { recursive: true, force: true }));
const home = join(root, 'home');
const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};
writeJson(join(home, '.claude.json'), { oauthAccount: { emailAddress: 'me@x' } });
writeJson(join(home, '.claude-team', '.claude.json'), { oauthAccount: { emailAddress: 'team@x' } });
writeJson(join(home, 'Library/Application Support/Margin/sessions/accounts.json'), { usage: { 'claude|me@x': { used: 0.43, resetsAt: Date.now() + 3600_000 } }, owners: {} });

const fakeClaude = join(root, 'claude');
writeFileSync(fakeClaude, `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const { basename } = require('node:path');
const name = process.env.CLAUDE_CONFIG_DIR ? basename(process.env.CLAUDE_CONFIG_DIR) : 'default';
process.stdin.resume();
process.stdin.on('end', () => {
  appendFileSync(${JSON.stringify(join(root, 'calls.log'))}, name + '\\n');
  const out = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'from ' + name } } });
  out({ type: 'result', is_error: false, result: 'from ' + name, session_id: 's-' + name });
});
`);
chmodSync(fakeClaude, 0o755);

const profile = join(root, 'profile');
const wrapper = join(root, 'margin-host');
writeFileSync(wrapper, [
  '#!/bin/bash',
  `export HOME=${JSON.stringify(home)}`,
  `export MARGIN_ACCOUNTS_HOME=${JSON.stringify(home)}`,
  `export MARGIN_CLAUDE_BIN=${JSON.stringify(fakeClaude)}`,
  'export MARGIN_APPROVE_ALL=1',
  `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(repoDir, 'native-host/host.mjs'))}`,
  '',
].join('\n'));
chmodSync(wrapper, 0o755);
writeJson(join(profile, 'NativeMessagingHosts/dev.margin.host.json'), { name: 'dev.margin.host', description: 'Margin e2e', path: wrapper, type: 'stdio', allowed_origins: [`chrome-extension://${ext}/`] });

const context = await chromium.launchPersistentContext(profile, { executablePath: chromePath, headless: true, locale: 'vi-VN', viewport: { width: 760, height: 900 }, args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'claude', enabled: true }, { id: 'chatgpt', enabled: false }], browserTools: [], roles: ['developer'] }));

const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#providers`);
await opt.waitForSelector('.provider[data-id="claude"]');
const claudeRow = opt.locator('.provider[data-id="claude"]');
const toggle = claudeRow.locator('[data-action="accounts"]');
ok('the Claude row offers its accounts', (await toggle.textContent()) === 'Tài khoản' && (await toggle.getAttribute('aria-expanded')) === 'false');
ok('the ChatGPT row offers its accounts too', await opt.locator('.provider[data-id="chatgpt"] [data-action="accounts"]').count() === 1);
await toggle.click();
await claudeRow.locator('.account').nth(1).waitFor({ timeout: 10000 }).catch(() => {});
const names = await claudeRow.locator('.account strong').allTextContents();
ok('the accounts list in scan order with the default first', JSON.stringify(names) === '["me@x","team@x"]', JSON.stringify(names));
const used = await claudeRow.locator('.account .provider-name span').allTextContents();
ok('an account with a reading shows its usage and when it resets, and one without shows none', used.length === 1 && /^Đã dùng 43% · đặt lại lúc \d{1,2}:\d{2}( (Thứ \d|Chủ Nhật))?$/.test(used[0]), JSON.stringify(used));
ok('the toggle reads Collapse while open', (await toggle.textContent()) === 'Thu gọn' && (await toggle.getAttribute('aria-expanded')) === 'true');
const before = await opt.evaluate(() => [...document.querySelectorAll('.provider')].map((item) => item.dataset.id).join());

for (const scheme of ['light', 'dark']) {
  await opt.emulateMedia({ colorScheme: scheme });
  await claudeRow.screenshot({ path: `accountsui-${scheme}.png` });
}

await claudeRow.locator('.account').first().locator('[data-drag-handle]').press('ArrowDown');
const moved = await claudeRow.locator('.account strong').allTextContents();
ok('ArrowDown on a handle moves the account down', JSON.stringify(moved) === '["team@x","me@x"]', JSON.stringify(moved));
ok('moving an account leaves the provider order alone', before === await opt.evaluate(() => [...document.querySelectorAll('.provider')].map((item) => item.dataset.id).join()));
ok('the moved handle keeps focus', await opt.evaluate(() => document.activeElement?.closest('.account')?.dataset.id) === 'me@x', await opt.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)));
await opt.click('button.save');
await opt.waitForFunction(() => document.querySelector('button.save').disabled);
const stored = await sw.evaluate(() => chrome.storage.local.get('accountOrder'));
ok('Save stores the chosen order', JSON.stringify(stored.accountOrder?.claude) === '["team@x","me@x"]', JSON.stringify(stored));

const page = await context.newPage();
await page.goto(await panelUrl(sw));
await page.waitForSelector('#prompt');
await page.fill('#prompt', 'hello');
await page.press('#prompt', 'Enter');
await page.waitForFunction(() => document.body.innerText.includes('from .claude-team'), null, { timeout: 15000 }).catch(() => {});
const calls = (() => {
  try {
    return readFileSync(join(root, 'calls.log'), 'utf8').trim().split('\n');
  } catch {
    return [];
  }
})();
ok('a new chat runs on the first account in the saved order', JSON.stringify(calls) === '[".claude-team"]', JSON.stringify(calls));

await opt.bringToFront();
await claudeRow.locator('.account[data-id="team@x"] input').uncheck();
const meSwitch = claudeRow.locator('.account[data-id="me@x"] input');
ok('the last account still on cannot be turned off', await meSwitch.isDisabled() && (await meSwitch.getAttribute('title')) === 'Cần ít nhất một tài khoản đang bật.');
await claudeRow.locator('.account[data-id="team@x"] input').check();
ok('turning an account back on frees the other switch', !(await meSwitch.isDisabled()));
await claudeRow.locator('.account[data-id="team@x"] input').uncheck();
await opt.click('button.save');
await opt.waitForFunction(() => document.querySelector('button.save').disabled);
const off = await sw.evaluate(() => chrome.storage.local.get('accountsOff'));
ok('Save stores the accounts turned off', JSON.stringify(off.accountsOff?.claude) === '["team@x"]', JSON.stringify(off));
for (const scheme of ['light', 'dark']) {
  await opt.emulateMedia({ colorScheme: scheme });
  await claudeRow.screenshot({ path: `accountsui-off-${scheme}.png` });
}

rmSync(join(root, 'calls.log'), { force: true });
await page.bringToFront();
await page.click('#new-chat');
await page.fill('#prompt', 'again');
await page.press('#prompt', 'Enter');
await page.waitForFunction(() => document.body.innerText.includes('from default'), null, { timeout: 15000 }).catch(() => {});
const later = (() => {
  try {
    return readFileSync(join(root, 'calls.log'), 'utf8').trim().split('\n');
  } catch {
    return [];
  }
})();
ok('a new chat skips the account turned off', JSON.stringify(later) === '["default"]', JSON.stringify(later));

rmSync(join(root, 'calls.log'), { force: true });
await page.click('.message.assistant >> nth=-1 >> .reply-dislike');
await page.fill('.feedback-note', 'Too long');
await page.press('.feedback-note', 'Enter');
const distillCalls = await (async () => {
  for (let tries = 0; tries < 50; tries += 1) {
    try {
      return readFileSync(join(root, 'calls.log'), 'utf8').trim().split('\n');
    } catch {
      await page.waitForTimeout(200);
    }
  }

  return [];
})();
ok('the hidden feedback prompt skips the account turned off', JSON.stringify(distillCalls) === '["default"]', JSON.stringify(distillCalls));
const nextWeek = await context.newPage();
await nextWeek.clock.install({ time: new Date(Date.now() - 3 * 86_400_000) });
await nextWeek.goto(`chrome-extension://${ext}/options.html#providers`);
await nextWeek.click('.provider[data-id="claude"] [data-action="accounts"]');
await nextWeek.locator('.provider[data-id="claude"] .account .provider-name span').first().waitFor({ timeout: 10000 }).catch(() => {});
const laterUsed = await nextWeek.locator('.provider[data-id="claude"] .account .provider-name span').allTextContents();
ok('a reset on another day names the weekday', /^Đã dùng 43% · đặt lại lúc \d{1,2}:\d{2} (Thứ \d|Chủ Nhật)$/.test(laterUsed[0] ?? ''), JSON.stringify(laterUsed));
const accountShot = await nextWeek.locator('.provider[data-id="claude"]').boundingBox();
for (const scheme of ['light', 'dark']) {
  await nextWeek.emulateMedia({ colorScheme: scheme });
  await nextWeek.screenshot({ path: `accountreset-${scheme}.png`, clip: accountShot });
}
await context.close();
