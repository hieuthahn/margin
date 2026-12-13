import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agyBinary } from './cli.mjs';
import { MAX_OUTGOING_BYTES } from './content.mjs';

const SETTINGS = {
  toolPermission: 'strict',
  allowNonWorkspaceAccess: false,
  useG1Credits: false,
  modelProvider: '',
  permissions: {
    deny: [
      'command(*)', 'unsandboxed(*)', 'read_file(*)', 'write_file(*)',
      'read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)',
    ],
  },
};
const TASK_ARGS = [
  '--mode', 'plan', '--disable-slash-commands', '--settings', JSON.stringify(SETTINGS),
  '--input-format', 'stream-json', '--output-format', 'stream-json',
];

function quota (output) {
  const { status, command } = JSON.parse(output);
  const groups = command?.data?.groups;
  if (status !== 'SUCCESS' || command?.name !== 'usage' || !Array.isArray(groups) || !groups.length) {
    return { error: 'usage' };
  }

  const result = [];
  for (const { name, buckets } of groups) {
    if (typeof name !== 'string' || !name.trim() || !Array.isArray(buckets) || !buckets.length) return { error: 'usage' };
    const rows = [];
    for (const { window, remaining_fraction: remaining, reset_time } of buckets) {
      if (typeof window !== 'string' || !window.trim() || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) {
        return { error: 'usage' };
      }
      const time = typeof reset_time === 'string' ? Date.parse(reset_time) : NaN;
      rows.push({ window, remaining, resetAt: Number.isFinite(time) ? time : null });
    }
    result.push({ name, buckets: rows });
  }

  return { groups: result };
}

function readEvents (stop) {
  let result;
  let pending = '';
  let bytes = 0;
  function consume (line) {
    if (!line.trim()) return;
    if (Buffer.byteLength(line) > MAX_OUTGOING_BYTES) return stop('limit');
    const event = JSON.parse(line);
    if (result || event.init?.permission_mode === 'always-proceed' || event.step_update?.step_type === 'tool' || event.step_update?.subagent_info) {
      return stop('failed');
    }
    if (event.event === 'result') result = event.result;
  }

  function push (chunk) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 8 * MAX_OUTGOING_BYTES) return stop('limit');
    const lines = (pending + chunk).split('\n');
    pending = lines.pop();
    if (Buffer.byteLength(pending) > MAX_OUTGOING_BYTES) return stop('limit');
    try {
      for (const line of lines) consume(line);
    } catch {
      stop('failed');
    }
  }

  function answer () {
    if (result?.status !== 'SUCCESS' || result.error) return { error: 'failed' };
    const text = typeof result.response === 'string' ? result.response.trim() : '';

    return text ? { text } : { error: 'empty' };
  }

  return { push, answer };
}

function execute (binary, cwd, task, signal) {
  return new Promise((resolve) => {
    const env = {};
    for (const key of ['HOME', 'USER', 'LOGNAME', 'PATH', 'LANG', 'TMPDIR', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const cli = spawn(binary, task ? TASK_ARGS : ['usage', '--json'], { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const events = task ? readEvents(stop) : null;
    let output = '';
    let error;
    function stop (reason) {
      if (error) return;
      error = reason;
      if (cli.pid) {
        try {
          process.kill(-cli.pid, 'SIGKILL');
        } catch {
          cli.kill('SIGKILL');
        }
      }
    }
    const timer = setTimeout(() => stop('timeout'), task ? 150000 : 25000);
    const cancel = () => stop('failed');
    signal.addEventListener('abort', cancel, { once: true });
    cli.on('error', (cause) => stop(cause.code === 'ENOENT' ? 'missing' : 'failed'));
    cli.stdout.setEncoding('utf8');
    cli.stdout.on('data', (chunk) => {
      if (error) return;
      if (events) return events.push(chunk);
      output += chunk;
      if (Buffer.byteLength(output) > MAX_OUTGOING_BYTES) stop('limit');
    });
    cli.stdout.once('end', () => {
      if (!error) events?.push('\n');
    });
    cli.stdin.on('error', cancel);
    cli.stdin.end(task ? JSON.stringify({ event: 'user', message: { content: task } }) + '\n' : '');
    cli.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      if (error || code !== 0) resolve({ error: error || (task ? 'failed' : 'usage') });
      else resolve(events ? events.answer() : { output });
    });
  });
}

export async function runAgy ({ type, task }, signal) {
  const run = type === 'agy-run';
  if (run && (typeof task !== 'string' || !task.trim())) return { error: 'empty' };
  if (run && task.length > 8000) return { error: 'limit' };
  const binary = agyBinary();
  if (!binary) return { error: 'missing' };

  try {
    const cwd = mkdtempSync(join(tmpdir(), 'margin-agy-'));
    try {
      const result = await execute(binary, cwd, run ? task : '', signal);

      return run || result.error ? result : quota(result.output);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  } catch {
    return { error: run ? 'failed' : 'usage' };
  }
}
