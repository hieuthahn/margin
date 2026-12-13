import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { repoDir } from '../paths.mjs';

const home = mkdtempSync(join(tmpdir(), 'margin-subscription-'));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));

function write (file, data) {
  const path = join(home, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));

  return path;
}

function accounts (env = {}, accountSelection) {
  const body = Buffer.from(JSON.stringify({ type: 'list-accounts', accountSelection }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  const raw = execFileSync(process.execPath, [join(repoDir, 'native-host/host.mjs')], {
    input: Buffer.concat([header, body]),
    env: { HOME: home, PATH: home, ...env },
  });
  assert.equal(raw.readUInt32LE(), raw.length - 4);
  const result = JSON.parse(raw.subarray(4));
  assert.equal(result.type, 'accounts');

  return result;
}

const fakeCli = '#!/bin/sh\necho called >> "$HOME/calls"\n';
const claude = write('.local/bin/claude', fakeCli);
const codex = write('codex', fakeCli);
chmodSync(claude, 0o755);
chmodSync(codex, 0o755);
const empty = accounts();
for (const provider of ['claude', 'chatgpt']) {
  assert.deepEqual(empty[provider], [{ key: 'default', label: 'default', login: false, used: null, resetsAt: null }]);
}
console.log('PASS An executable alone leaves the manual default available without suggesting a login');

function codexAuth (email, plan) {
  const claims = { email, 'https://api.openai.com/auth': { chatgpt_plan_type: plan } };
  const id_token = `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;

  return { tokens: { id_token, access_token: 'secret-access', refresh_token: 'secret-refresh' } };
}

write('.claude.json', { oauthAccount: { emailAddress: 'one@example.org', subscriptionType: 'max' } });
write('.claude-copy/.claude.json', { oauthAccount: { emailAddress: 'one@example.org' } });
write('.claude-team/.claude.json', { oauthAccount: { emailAddress: 'two@example.org' } });
write('.codex/auth.json', codexAuth('one@example.org', 'plus'));
write('.codex-other/auth.json', codexAuth('two@example.org', 'secret-plan'));
write('.codex-t3/work/auth.json', codexAuth('three@example.org', 'team'));
write('.codex-t3/copy/auth.json', codexAuth('one@example.org', 'pro'));
const listed = accounts();
const logins = (rows) => rows.filter(({ login }) => login).map(({ key, plan }) => [key, plan]);
assert.deepEqual(logins(listed.claude), [['one@example.org', 'Max'], ['two@example.org', undefined]]);
assert.deepEqual(logins(listed.chatgpt), [['one@example.org', 'Plus'], ['two@example.org', undefined], ['three@example.org', 'Team']]);
assert.ok(!JSON.stringify(listed).includes(home));
assert.doesNotMatch(JSON.stringify(listed), /secret|id_token|access_token|refresh_token/);
console.log('PASS The host lists local logins and known plans once per email in default, named and T3 order');

const broken = write('.claude-broken/.claude.json', '{');
write('.claude-key/.claude.json', { primaryApiKey: 'secret-key' });
write('.claude-invalid/.claude.json', { oauthAccount: { emailAddress: { value: 'secret' } } });
write('.codex-key/auth.json', { OPENAI_API_KEY: 'secret-key' });
write('.codex-blank/auth.json', {});
write('.codex-broken/auth.json', { tokens: { id_token: 'secret-invalid' } });
write('.codex-invalid/auth.json', codexAuth('/secret/path', 'plus'));
write('.codex-explicit/auth.json', { auth_mode: 'apikey', ...codexAuth('api@example.org', 'plus') });
const truncated = codexAuth('incomplete@example.org', 'plus');
truncated.tokens.id_token = truncated.tokens.id_token.slice(0, -2);
write('.codex-truncated/auth.json', truncated);
const mixed = accounts();
assert.deepEqual(logins(mixed.claude), logins(listed.claude));
assert.deepEqual(logins(mixed.chatgpt), logins(listed.chatgpt));
assert.equal(mixed.chatgpt.find(({ key }) => key === '.codex-key')?.login, false);
assert.doesNotMatch(JSON.stringify(mixed), /secret/);
assert.equal(readFileSync(broken, 'utf8'), '{');
console.log('PASS Invalid metadata and API-only profiles stay out of suggestions without changing the files');

chmodSync(claude, 0o644);
const onlyCodex = accounts();
assert.deepEqual(logins(onlyCodex.claude), []);
assert.deepEqual(logins(onlyCodex.chatgpt), logins(listed.chatgpt));
console.log('PASS A missing Claude executable does not hide ChatGPT logins');

chmodSync(codex, 0o644);
for (const unavailable of [accounts(), accounts({ MARGIN_CLAUDE_BIN: home, MARGIN_CODEX_BIN: join(home, 'missing') })]) {
  assert.ok(unavailable.claude.length > 0 && unavailable.chatgpt.length > 0);
  assert.ok([...unavailable.claude, ...unavailable.chatgpt].every(({ login }) => login === false));
}
const custom = accounts({ MARGIN_CLAUDE_BIN: process.execPath, MARGIN_CODEX_BIN: process.execPath });
assert.deepEqual(logins(custom.claude), logins(listed.claude));
assert.deepEqual(logins(custom.chatgpt), logins(listed.chatgpt));
assert.equal(existsSync(join(home, 'calls')), false);
assert.equal(existsSync(join(home, 'Library')), false);
console.log('PASS The host checks executable files including custom paths without starting CLIs or creating sessions');

process.env.HOME = home;
process.env.MARGIN_ACCOUNTS_HOME = home;
process.env.MARGIN_CLAUDE_BIN = claude;
process.env.MARGIN_CODEX_BIN = codex;
const { accountQueue, runOnAccounts } = await import('../../../native-host/accounts.mjs');
const queued = (provider, options) => accountQueue(provider, null, options).map(({ key }) => key);
const selected = ['two@example.org', 'three@example.org', '.codex-key', 'api@example.org'];
assert.deepEqual(queued('chatgpt', { selected }), []);
chmodSync(claude, 0o755);
chmodSync(codex, 0o755);
assert.deepEqual(queued('chatgpt', { selected, order: ['three@example.org'] }), ['three@example.org', 'two@example.org']);
assert.deepEqual(queued('chatgpt', { selected, off: ['two@example.org'] }), ['three@example.org']);
assert.deepEqual(queued('chatgpt', { selected: [] }), []);
assert.deepEqual(queued('claude', { selected }), ['two@example.org']);
assert.deepEqual(accounts({}, { claude: selected, chatgpt: [] }).next, { claude: 'two@example.org', chatgpt: null });
assert.deepEqual(queued('claude', {}), ['one@example.org', 'two@example.org']);
console.log('PASS An explicit selection limits rotation to available logins and respects ordering and disabled accounts');

assert.equal(accountQueue('claude', 'owner-unknown', { selected })[0].sessionId, null);
write('.claude.json', {});
write('.claude-copy/.claude.json', {});
write('.claude-team/.claude.json', { oauthAccount: { emailAddress: 'new@example.org' } });
assert.deepEqual(queued('claude', {}), ['default', 'new@example.org']);
assert.equal(accounts({}, { claude: selected }).next.claude, null);
const refused = await runOnAccounts('claude', 'previous', { selected }, () => assert.fail('Unexpected CLI call'), () => assert.fail('Unexpected account switch'));
assert.equal(refused.ok, false);
assert.match(refused.reason, /selected accounts.*available/i);
assert.equal(refused.sessionId, 'previous');
assert.equal(existsSync(join(home, 'Library')), false);
console.log('PASS Losing the selected login prevents sending the conversation to a new account or the default');

const agy = write('.local/bin/agy', fakeCli);
chmodSync(agy, 0o644);
assert.equal(accounts().installed?.antigravity, false);
chmodSync(agy, 0o755);
const suggested = accounts();
assert.equal(suggested.installed.antigravity, true);
assert.equal(suggested.gemini, undefined);
assert.ok(!existsSync(join(home, 'calls')));
console.log('PASS An installed Google app suggests setup without running it or claiming a subscription');

write('.codex/auth.json', { auth_mode: 'apikey', ...codexAuth('three@example.org', 'plus') });
const duplicate = accounts({}, { chatgpt: ['three@example.org'] });
assert.equal(duplicate.next.chatgpt, 'three@example.org');
assert.equal(duplicate.chatgpt.find(({ key }) => key === 'three@example.org').plan, 'Team');
console.log('PASS An old API profile cannot hide a selected login for the same email');
