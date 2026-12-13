import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { nativeHostProfile } from '../native-profile.mjs';
import { ok, panelUrl } from '../harness.mjs';

const home = mkdtempSync(join(tmpdir(), 'margin-setup-'));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));
function add (folder, emailAddress) {
  const dir = join(home, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress } }));
}
add('.claude-a', 'alpha@example.test');
add('.claude-b', 'beta@example.test');
const log = join(home, 'turns');
const claude = join(home, 'claude');
writeFileSync(claude, `#!${process.execPath}
process.stdin.resume();
process.stdin.on('end', () => {
  const name = require('node:path').basename(process.env.CLAUDE_CONFIG_DIR ?? 'default');
  require('node:fs').appendFileSync(${JSON.stringify(log)}, name + '\\n');
  const out = (message) => console.log(JSON.stringify(message));
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'served by ' + name } } });
  out({ type: 'result', is_error: false, result: 'served by ' + name, session_id: 'turn-' + name });
});
`);
chmodSync(claude, 0o755);
const path = process.env.PATH;
process.env.PATH = home;
const profile = await nativeHostProfile({ home });
process.env.PATH = path;
const context = await chromium.launchPersistentContext(profile, {
  executablePath: chromePath, headless: true, locale: 'vi-VN',
  args: [`--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
await sw.evaluate(() => chrome.storage.local.set({ browserTools: [], cliModels: { fetchedAt: Date.now() } }));
const page = await context.newPage();
await page.goto(await panelUrl(sw));
await page.waitForSelector('.subscription-offer', { timeout: 5000 });
ok('Chrome receives both named logins through the native host without adding an empty default', await page.locator('.subscription-profile').count() === 2);
await page.uncheck('.subscription-offer input[value="alpha@example.test"]');
await page.click('.subscription-offer .onboard-primary');
await page.waitForFunction(() => document.getElementById('onboard').hidden && !document.getElementById('composer').inert);
add('', 'new@example.test');
await page.fill('#prompt', 'first turn');
await page.press('#prompt', 'Enter');
await page.waitForSelector('.message.assistant:has-text("served by .claude-b")', { timeout: 8000 });
ok('only the chosen profile receives the turn, even after a new default login appears', readFileSync(log, 'utf8').trim() === '.claude-b');
await context.close();
