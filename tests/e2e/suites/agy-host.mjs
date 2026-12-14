import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { repoDir } from '../paths.mjs';

const home = realpathSync(mkdtempSync(join(repoDir, 'tests/e2e/.agy-')));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));
const log = join(home, 'calls');
const usage = { type: 'agy-usage' };
const run = (task) => ({ type: 'agy-run', task });
const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];

function frame (message) {
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);

  return Buffer.concat([header, body]);
}

async function request (message, { duplicate, disconnect, timeout } = {}) {
  const args = [join(repoDir, 'native-host/host.mjs')];
  if (timeout) {
    const shorten = 'const timer = setTimeout; globalThis.setTimeout = (fn, ms) => timer(fn, ms === 25000 ? 450 : ms)';
    args.unshift('--import', 'data:text/javascript,' + encodeURIComponent(shorten));
  }
  const host = spawn(process.execPath, args, {
    env: { HOME: home, PATH: '.:' + home, TMPDIR: home, HTTPS_PROXY: 'http://proxy.test', NO_PROXY: 'localhost', GEMINI_API_KEY: 'secret', GOOGLE_API_KEY: 'secret', OPENAI_API_KEY: 'secret', GOOGLE_APPLICATION_CREDENTIALS: 'secret' },
    timeout: 5000, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const closed = once(host, 'close');
  const chunks = [];
  host.stdout.on('data', (chunk) => chunks.push(chunk));
  host.stdin.write(frame({ type: 'ping' }));
  await once(host.stdout, 'data');
  assert.deepEqual(JSON.parse(chunks[0].subarray(4)), { type: 'pong', accountSelection: true, agy: true });
  const before = calls().length;
  host.stdin.write(duplicate ? Buffer.concat([frame(message), frame(message)]) : frame(message));
  if (disconnect) {
    while (calls().length === before && !host.killed) await delay(10);
    host.stdin.end();
  }
  assert.deepEqual(await closed, [0, null]);
  const output = Buffer.concat(chunks.slice(1));
  if (disconnect) {
    assert.equal(output.length, 0);
    return;
  }
  assert.equal(output.readUInt32LE(), output.length - 4);

  return JSON.parse(output.subarray(4));
}

async function refused (message, error, options) {
  assert.deepEqual(await request(message, options), { type: 'agy', error });
}

const sessions = join(home, 'Library/Application Support/Margin/sessions');
mkdirSync(sessions, { recursive: true });
writeFileSync(join(sessions, 'agy'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
await refused(usage, 'missing');
await refused(run('task'), 'missing');
console.log('PASS A ping advertises protocol support without claiming a local installation');

mkdirSync(join(home, '.local/bin'), { recursive: true });
writeFileSync(join(home, '.local/bin/agy'), `#!${process.execPath}
import fs from 'node:fs';
const input = fs.readFileSync(0, 'utf8');
const args = process.argv.slice(2);
const { HOME } = process.env;
const out = (event) => console.log(JSON.stringify(event));
fs.appendFileSync(HOME + '/calls', JSON.stringify({ args, input, cwd: process.cwd(), env: process.env, pid: process.pid }) + '\\n');
if (args[0] === 'usage') {
  const data = fs.readFileSync(HOME + '/usage', 'utf8');
  if (data === 'stall') setInterval(() => {}, 1000);
  else console.log(data);
} else {
  const task = JSON.parse(input).message.content;
  out({ event: 'init', init: { permission_mode: 'strict' } });
  out({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'secret partial' } });
  console.error('secret diagnostic');
  if (task === 'many') {
    for (let i = 0; i < 1300; i++) out({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'y'.repeat(800) } });
  }
  if (task === 'unsafe') {
    out({ event: 'init', init: { permission_mode: 'always-proceed' } });
    setTimeout(() => fs.writeFileSync(HOME + '/continued', 'ran'), 600);
  }
  if (task === 'tool') out({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'read_file' } });
  if (task === 'exit') process.exitCode = 1;
  if (task === 'stall') {
    process.on('SIGTERM', () => {});
    setInterval(() => {}, 1000);
  } else if (task === 'flood') {
    process.stdout.write('x'.repeat(2000000));
  } else {
    out({ event: 'result', result: { status: task === 'error' ? 'ERROR' : 'SUCCESS', response: task === 'empty' ? ' ' : 'Điều này đúng.\\n', conversation_id: 'secret' } });
  }
}
`, { mode: 0o700 });
await refused(run('   '), 'empty');
await refused(run({}), 'empty');
await refused(run('a'.repeat(8001)), 'limit');
assert.deepEqual(calls(), []);
console.log('PASS Empty, malformed and oversized tasks never launch a process');

const reset = '2026-12-13T12:00:00Z';
const quota = (groups) => ({ status: 'SUCCESS', account: 'secret', command: { name: 'usage', data: { groups } } });
const valid = quota([{ name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.35, reset_time: reset }, { window: 'weekly', remaining_fraction: 0 }] }]);
const writeUsage = (data) => writeFileSync(join(home, 'usage'), typeof data === 'string' ? data : JSON.stringify(data));
writeUsage(valid);
assert.deepEqual(await request(usage), { type: 'agy', groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remaining: 0.35, resetAt: Date.parse(reset) }, { window: 'weekly', remaining: 0, resetAt: null }] }] });
renameSync(join(home, '.local/bin/agy'), join(home, 'agy'));
assert.deepEqual(calls()[0].args, ['usage', '--json']);
assert.equal(calls()[0].input, '');
for (const data of ['bad json', quota([]), { ...valid, status: 'ERROR' }, quota([{ name: 'bad', buckets: [{ window: '5h', remaining_fraction: 2 }] }])]) {
  writeUsage(data);
  await refused(usage, 'usage');
}
console.log('PASS Only usable quota data crosses the port, including zero remaining and absent reset times');

const task = '/usage\n"hello"\n{"event":"user"}';
const count = calls().length;
assert.deepEqual(await request({ ...run(task), content: 'secret', browserTools: ['secret'] }, { duplicate: true }), { type: 'agy', text: 'Điều này đúng.' });
assert.equal(calls().length, count + 1);
const { args, input } = calls().at(-1);
assert.deepEqual(JSON.parse(input), { event: 'user', message: { content: task } });
assert.equal(input.split('\n').length, 2);
const flag = (name) => args[args.indexOf(name) + 1];
assert.equal(flag('--input-format'), 'stream-json');
assert.equal(flag('--output-format'), 'stream-json');
assert.equal(flag('--mode'), 'plan');
assert.ok(args.includes('--disable-slash-commands'));
assert.doesNotMatch(JSON.stringify(args), /secret|hello|skip-permissions|--continue|--conversation/);
const settings = JSON.parse(flag('--settings'));
assert.equal(settings.toolPermission, 'strict');
assert.equal(settings.useG1Credits, false);
assert.equal(settings.modelProvider, '');
assert.equal(settings.allowNonWorkspaceAccess, false);
for (const action of ['command', 'unsandboxed', 'read_file', 'write_file', 'read_url', 'execute_url', 'download_url', 'mcp']) {
  assert.ok(settings.permissions.deny.includes(action + '(*)'));
}
console.log('PASS One port accepts one typed task on stdin with strict tool limits and no inherited API or credit preference');

for (const task of ['tool', 'exit', 'error']) await refused(run(task), 'failed');
await refused(run('unsafe'), 'failed');
assert.ok(!existsSync(join(home, 'continued')), 'unsafe run must stop before it continues');
assert.deepEqual(await request(run('many')), { type: 'agy', text: 'Điều này đúng.' });
assert.equal(calls()[0].env.HTTPS_PROXY, 'http://proxy.test');
assert.equal(calls()[0].env.NO_PROXY, 'localhost');
await refused(run('empty'), 'empty');
await refused(run('flood'), 'limit');
writeUsage('stall');
await refused(usage, 'timeout', { timeout: true });
await request(run('stall'), { disconnect: true });
for (const { cwd, env, pid } of calls()) {
  assert.doesNotMatch(JSON.stringify(env), /secret/);
  assert.ok(cwd.startsWith(home + '/'));
  assert.equal(existsSync(cwd), false);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
}
assert.equal(new Set(calls().map(({ cwd }) => cwd)).size, calls().length);
console.log('PASS Denials, failures, timeout, large output and disconnect leave no task process, workspace or partial answer');
