import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoDir } from '../paths.mjs';

const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const home = mkdtempSync(join(tmpdir(), 'margin-accounts-'));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));

const writeJson = (path, value) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};
const idToken = (email) => `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.x`;
writeJson(join(home, '.claude.json'), { oauthAccount: { emailAddress: 'a@x' } });
writeJson(join(home, '.claude-b', '.claude.json'), { oauthAccount: { emailAddress: 'b@x' } });
writeJson(join(home, '.claude-copy-of-a', '.claude.json'), { oauthAccount: { emailAddress: 'a@x' } });
writeJson(join(home, '.claude-mem', 'notes.json'), {});
writeJson(join(home, '.codex', 'auth.json'), { tokens: { id_token: idToken('c@x') } });
writeJson(join(home, '.codex-t3', 'd', 'auth.json'), { tokens: { id_token: idToken('d@x') } });
writeFileSync(join(home, '.codex-t3', 'd', 'config.toml'), '[mcp_servers.private]\ncommand = "private-mcp"\n');

const shared = `
const { appendFileSync, readFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const plans = JSON.parse(readFileSync(join(process.env.HOME, 'plan.json'), 'utf8'));
const out = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
const log = (entry) => appendFileSync(join(process.env.HOME, 'calls.log'), JSON.stringify(entry) + '\\n');
`;
const fakeClaude = join(home, 'claude');
writeFileSync(fakeClaude, `#!${process.execPath}
${shared}
const name = process.env.CLAUDE_CONFIG_DIR ? basename(process.env.CLAUDE_CONFIG_DIR) : 'default';
const plan = plans.claude?.[name] ?? {};
const args = process.argv.slice(2);
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  log({ cli: 'claude', name, resume: args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null, transcript: input.includes('previous_conversation') });
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  if (plan.refusedText) {
    out({ type: 'result', is_error: true, result: "You've hit your weekly limit · resets 9pm (Asia/Saigon)", session_id: 'x' });
    process.exit(1);
  }
  if (plan.rejected) {
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt, unifiedWindows: { five_hour: { utilization: 1, resetsAt } } } });
    out({ type: 'result', is_error: true, result: "You've hit your limit", session_id: 'x' });
    process.exit(1);
  }
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'from ' + name } } });
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: plan.used ?? 0.1, resetsAt } } } });
  out({ type: 'result', is_error: false, result: 'from ' + name, session_id: 's-' + name });
});
`);
const fakeCodex = join(home, 'codex');
writeFileSync(fakeCodex, `#!${process.execPath}
${shared}
const name = process.env.CODEX_HOME ? basename(process.env.CODEX_HOME) : 'default';
const plan = plans.chatgpt?.[name] ?? {};
let buffer = '';
let threadId = null;
let resumed = false;
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines) {
    const { id, method, params } = JSON.parse(line);
    if (method === 'account/rateLimits/read') {
      out({ id, result: { ordinaryUsageAllowed: true, rateLimits: { primary: { usedPercent: (plan.used ?? 0.1) * 100, resetsAt: Math.floor(Date.now() / 1000) + 3600 } } } });
    } else if (method === 'thread/start' || method === 'thread/resume') {
      resumed = method === 'thread/resume';
      threadId = params.threadId ?? 't-' + name;
      out({ id, result: { thread: { id: threadId } } });
    } else if (method === 'turn/start') {
      log({ cli: 'codex', name, offPrivate: process.argv.includes('mcp_servers.private.enabled=false'), resume: resumed ? threadId : null, transcript: params.input[0].text.includes('previous_conversation') });
      out({ id, result: { turn: {} } });
      if (plan.limitError) {
        out({ method: 'error', params: { error: { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' }, willRetry: false } });
        out({ method: 'turn/completed', params: { turn: { status: 'failed' } } });
      } else {
        out({ method: 'item/agentMessage/delta', params: { itemId: 'i', delta: 'from ' + name } });
        out({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
      }
    } else if (id !== undefined) {
      out({ id, result: {} });
    }
  }
});
`);
chmodSync(fakeClaude, 0o755);
chmodSync(fakeCodex, 0o755);

/**
 * Send one message to the real native host and collect every message it sends back.
 * @param {object} message
 * @returns {Promise<Array<object>>}
 */
function exchange (message) {
  const host = spawn(process.execPath, [join(repoDir, 'native-host/host.mjs')], {
    env: { PATH: process.env.PATH, HOME: home, MARGIN_ACCOUNTS_HOME: home, MARGIN_CLAUDE_BIN: fakeClaude, MARGIN_CODEX_BIN: fakeCodex, MARGIN_APPROVE_ALL: '1' },
  });
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  host.stdin.write(Buffer.concat([header, body]));
  if (message.type !== 'run') {
    host.stdin.end();
  }
  let raw = Buffer.alloc(0);
  host.stdout.on('data', (chunk) => {
    raw = Buffer.concat([raw, chunk]);
  });

  return new Promise((resolve) => host.on('close', () => {
    const messages = [];
    for (let at = 0; at + 4 <= raw.length; at += 4 + raw.readUInt32LE(at)) {
      messages.push(JSON.parse(raw.subarray(at + 4, at + 4 + raw.readUInt32LE(at)).toString('utf8')));
    }
    resolve(messages);
  }));
}

/**
 * Run one turn through the real native host and collect what it sends back plus the CLI calls it made.
 * @param {object} plan
 * @param {string} provider
 * @param {string | null} sessionId
 * @param {Record<string, Array<string>>} [accountOrder]
 * @param {Record<string, Array<string>>} [accountsOff]
 * @returns {Promise<{ messages: Array<object>, calls: Array<object> }>}
 */
async function turn (plan, provider, sessionId = null, accountOrder = undefined, accountsOff = undefined) {
  writeFileSync(join(home, 'plan.json'), JSON.stringify(plan));
  rmSync(join(home, 'calls.log'), { force: true });
  const messages = await exchange({
    type: 'run',
    chain: [{ provider, model: 'm', effort: 'low' }],
    content: 'next question',
    system: 'system',
    transcript: [{ role: 'user', text: 'first' }, { role: 'assistant', text: 'answer' }],
    sessions: sessionId ? { [provider]: sessionId } : {},
    accountOrder,
    accountsOff,
    browserTools: [],
  });
  let calls = [];
  try {
    calls = readFileSync(join(home, 'calls.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  } catch {
    // noop
  }

  return { messages, calls };
}
const done = (messages) => messages.find((message) => message.type === 'done');
const switched = (messages) => messages.filter((message) => message.code === 'account-switched').map((message) => message.label);

process.env.HOME = home;
process.env.MARGIN_ACCOUNTS_HOME = home;
const { scanAccounts } = await import('../../../native-host/accounts.mjs');
ok('Claude accounts are the default login and each other email once', JSON.stringify(scanAccounts('claude').map((account) => account.key)) === '["a@x","b@x"]', JSON.stringify(scanAccounts('claude')));
ok('Codex accounts include the T3 folders', JSON.stringify(scanAccounts('chatgpt').map((account) => account.key)) === '["c@x","d@x"]', JSON.stringify(scanAccounts('chatgpt')));

let run = await turn({}, 'claude', 'from-before-rotation');
ok('a session from before rotation resumes on the default account', run.calls[0]?.name === 'default' && run.calls[0]?.resume === 'from-before-rotation' && !switched(run.messages).length, JSON.stringify(run.calls));

run = await turn({ claude: { default: { used: 0.95 } } }, 'claude');
ok('a new chat starts on the default account', done(run.messages)?.sessionId === 's-default' && !switched(run.messages).length, JSON.stringify(run.calls));

run = await turn({}, 'claude', 's-default');
ok('the next turn leaves the account past 90%', run.calls.length === 1 && run.calls[0].name === '.claude-b', JSON.stringify(run.calls));
ok('the switch drops the old session and resends the chat', run.calls[0]?.resume === null && run.calls[0]?.transcript === true);
ok('the panel hears which account took over', JSON.stringify(switched(run.messages)) === '["b@x"]', JSON.stringify(run.messages));

run = await turn({}, 'claude', 's-.claude-b');
ok('a chat stays on its own account while it has room', run.calls[0]?.name === '.claude-b' && run.calls[0]?.resume === 's-.claude-b' && !switched(run.messages).length, JSON.stringify(run.calls));

run = await turn({ claude: { '.claude-b': { rejected: true } } }, 'claude', 's-.claude-b');
ok('a rejected turn retries on the next account', JSON.stringify(run.calls.map((call) => call.name)) === '[".claude-b","default"]' && done(run.messages)?.sessionId === 's-default', JSON.stringify(run.calls));
ok('the retry tells the panel', JSON.stringify(switched(run.messages)) === '["a@x"]', JSON.stringify(switched(run.messages)));

run = await turn({ chatgpt: { default: { used: 0.95 } } }, 'chatgpt');
ok('the account switched to has its own MCP servers turned off', run.calls[0]?.offPrivate === true, JSON.stringify(run.calls));
ok('Codex skips an account past 90% before starting a turn', JSON.stringify(run.calls.map((call) => call.name)) === '["d"]' && done(run.messages)?.sessionId === 't-d', JSON.stringify(run.calls));

run = await turn({ chatgpt: { default: { used: 0.95 }, d: { used: 0.97 } } }, 'chatgpt');
ok('the last account still answers when every account is past 90%', run.calls.length === 1 && Boolean(done(run.messages)), JSON.stringify(run.calls));

run = await turn({ chatgpt: { default: { limitError: true }, d: { limitError: true } } }, 'chatgpt', 't-d');
ok('a usage limit error on every account ends in an error', run.calls.length === 2 && run.messages.some((message) => message.type === 'error'), JSON.stringify(run.calls));

rmSync(join(home, 'Library/Application Support/Margin/sessions/accounts.json'));
run = await turn({}, 'claude', null, { claude: ['b@x', 'a@x'] });
ok('a new chat starts on the first account in the chosen order', run.calls[0]?.name === '.claude-b' && !switched(run.messages).length, JSON.stringify(run.calls));

run = await turn({}, 'claude', null, { claude: ['ghost@x'] });
ok('an account that is not signed in is left out of the order', run.calls[0]?.name === 'default', JSON.stringify(run.calls));

run = await turn({ claude: { default: { rejected: true } } }, 'claude', null, { claude: ['a@x', 'b@x'] });
ok('a refused turn moves to the next account in the chosen order', JSON.stringify(run.calls.map((call) => call.name)) === '["default",".claude-b"]', JSON.stringify(run.calls));

rmSync(join(home, 'Library/Application Support/Margin/sessions/accounts.json'));
await turn({}, 'claude');
run = await turn({}, 'claude', null, undefined, { claude: ['a@x'] });
ok('a new chat skips an account that is turned off', JSON.stringify(run.calls.map((call) => call.name)) === '[".claude-b"]' && !switched(run.messages).length, JSON.stringify(run.calls));

run = await turn({}, 'claude', 's-default', undefined, { claude: ['a@x'] });
ok('a chat on an account turned off moves to the next one and says so', run.calls[0]?.name === '.claude-b' && run.calls[0]?.transcript === true && JSON.stringify(switched(run.messages)) === '["b@x"]', JSON.stringify(run.calls));

run = await turn({}, 'claude', null, undefined, { claude: ['a@x', 'b@x'] });
ok('turning every account off ends the turn with an error and runs nothing', !run.calls.length && run.messages.some((message) => message.type === 'error' && /turned off/.test(message.message)), JSON.stringify(run.messages));

run = await turn({ claude: { default: { refusedText: true } } }, 'claude');
ok('a weekly limit message without a rate limit event still moves the turn on', JSON.stringify(run.calls.map((call) => call.name)) === '["default",".claude-b"]' && Boolean(done(run.messages)), JSON.stringify(run.calls));

const [listed] = await exchange({ type: 'list-accounts' });
ok('the host lists each provider\'s accounts in scan order', JSON.stringify(listed?.claude?.map((account) => account.key)) === '["a@x","b@x"]' && JSON.stringify(listed?.chatgpt?.map((account) => account.key)) === '["c@x","d@x"]', JSON.stringify(listed));
ok('a listed account carries its last usage or null', listed?.claude?.[0]?.used === 0.1 && listed?.claude?.[1]?.used === 0.1 && listed?.chatgpt?.[0]?.used === null, JSON.stringify(listed?.claude));
const [following] = await exchange({ type: 'list-accounts', sessions: { claude: 's-.claude-b' }, accountOrder: { claude: ['a@x', 'b@x'] } });
const [opening] = await exchange({ type: 'list-accounts', accountOrder: { claude: ['a@x', 'b@x'] }, accountsOff: { chatgpt: ['c@x'] } });
ok('the host names the account a chat keeps going on', following?.next?.claude === 'b@x', JSON.stringify(following?.next));
ok('the host names the first account in order for a new chat, past the ones turned off', opening?.next?.claude === 'a@x' && opening?.next?.chatgpt === 'd@x', JSON.stringify(opening?.next));
