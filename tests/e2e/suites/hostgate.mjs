import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { repoDir } from '../paths.mjs';

const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const dir = mkdtempSync(`${tmpdir()}/margin-gate-`);
const fakeClaude = `${dir}/claude`;
const fakeCodex = `${dir}/codex`;
writeFileSync(fakeClaude, `#!${process.execPath}
const { writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(`${dir}/claude-args.json`)}, JSON.stringify(process.argv.slice(2)));
let buffer = '';
let asked = false;
const out = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
const finish = (answer) => {
  writeFileSync(${JSON.stringify(`${dir}/claude-answer.json`)}, JSON.stringify(answer ?? null));
  out({ type: 'result', is_error: false, result: 'done', session_id: 's1' });
  setTimeout(() => process.exit(0), 3000);
};
const timer = setTimeout(() => finish(null), 2500);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines.filter(Boolean)) {
    const message = JSON.parse(line);
    if (message.type === 'user' && !asked) {
      asked = true;
      out({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'mcp__docs__click', input: { selector: '#buy' }, tool_use_id: 'u1' } });
    } else if (message.type === 'control_response') {
      clearTimeout(timer);
      finish(message);
    }
  }
});
process.stdin.on('end', () => process.exit(0));
`);
writeFileSync(fakeCodex, `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(`${dir}/codex-args.json`)}, JSON.stringify(process.argv.slice(2)));
`);
chmodSync(fakeClaude, 0o755);
chmodSync(fakeCodex, 0o755);

const browserTools = [{ name: 'docs', command: 'npx', args: ['docs-mcp'], readTools: ['search'], actionTools: ['click'] }];

/**
 * Run one turn through the host as the browser would, answering each approval request with the given choice.
 * @param {string} provider
 * @param {boolean} allow
 * @returns {Promise<Array<object>>}
 */
function runTurn (provider, allow) {
  rmSync(`${dir}/claude-answer.json`, { force: true });

  return new Promise((resolve) => {
    const host = spawn(process.execPath, [`${repoDir}/native-host/host.mjs`], {
      env: { ...process.env, HOME: dir, MARGIN_ACCOUNTS_HOME: dir, MARGIN_CLAUDE_BIN: fakeClaude, MARGIN_CODEX_BIN: fakeCodex, MARGIN_APPROVE_ALL: '1' },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const frame = (message) => {
      const body = Buffer.from(JSON.stringify(message));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length, 0);
      host.stdin.write(Buffer.concat([header, body]));
    };
    const received = [];
    let pending = Buffer.alloc(0);
    host.stdout.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32LE(0)) {
        const message = JSON.parse(pending.subarray(4, 4 + pending.readUInt32LE(0)).toString('utf8'));
        pending = pending.subarray(4 + pending.readUInt32LE(0));
        received.push(message);
        if (message.type === 'confirm-tool') {
          frame({ type: 'tool-answer', id: message.id, allowed: allow });
        }
      }
    });
    const timer = setTimeout(() => host.kill('SIGKILL'), 15000);
    host.on('close', () => {
      clearTimeout(timer);
      resolve(received);
    });
    frame({ type: 'run', chain: [{ provider, model: 'haiku', effort: 'low' }], system: 'Test.', content: 'Buy it.', sessions: {}, transcript: [], allowActions: true, askActions: true, browserTools });
  });
}

const read = (name) => (existsSync(`${dir}/${name}`) ? JSON.parse(readFileSync(`${dir}/${name}`, 'utf8')) : null);

const denied = await runTurn('claude', false);
const claudeArgs = read('claude-args.json') ?? [];
const preApproved = claudeArgs.slice(claudeArgs.indexOf('--allowedTools') + 1).filter((arg) => arg.startsWith('mcp__'));
ok('Claude keeps read tools pre-approved', preApproved.includes('mcp__docs__search'), JSON.stringify(claudeArgs));
ok('Claude never pre-approves an action tool', !preApproved.includes('mcp__docs__click'), JSON.stringify(preApproved));
const asked = denied.find((message) => message.type === 'confirm-tool');
ok('an action call asks the browser with its exact input', asked?.name?.includes('click') && asked?.input?.selector === '#buy', JSON.stringify(denied));
ok('Deny reaches Claude as a denied call', read('claude-answer.json')?.response?.response?.behavior === 'deny', JSON.stringify(read('claude-answer.json')));

await runTurn('claude', true);
const allowedAnswer = read('claude-answer.json')?.response;
ok('Allow reaches Claude with the same input', allowedAnswer?.request_id === 'r1' && allowedAnswer?.response?.behavior === 'allow' && allowedAnswer?.response?.updatedInput?.selector === '#buy', JSON.stringify(allowedAnswer));

await runTurn('chatgpt', true);
const codexArgs = (read('codex-args.json') ?? []).join(' ');
const enabled = /mcp_servers\.docs\.enabled_tools=(\[[^\]]*\])/.exec(codexArgs)?.[1] ?? '';
ok('Codex keeps read tools', enabled.includes('"search"'), codexArgs);
ok('Codex, which cannot ask per call here, never gets an action tool', enabled !== '' && !enabled.includes('"click"'), codexArgs);
rmSync(dir, { recursive: true, force: true });
