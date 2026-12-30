import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, test } from 'node:test';

const HOST = new URL('../native-host/host.mjs', import.meta.url).pathname;
const home = mkdtempSync(join(tmpdir(), 'margin-codex-images-'));
const workDir = join(home, 'Library/Application Support/Margin/sessions');
const codex = join(home, 'codex');
writeFileSync(codex, `#!${process.execPath}
let buffer = '';
process.on('SIGTERM', () => setTimeout(() => process.exit(0), 100));
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines) {
    const { id, method } = JSON.parse(line);
    if (id !== undefined) console.log(JSON.stringify({ id, result: method === 'thread/start' ? { thread: { id: 't' } } : {} }));
  }
});
`);
chmodSync(codex, 0o755);
const running = new Set();
const images = () => (existsSync(workDir) ? readdirSync(workDir).filter((name) => name.startsWith('image-')).sort() : []);
const until = async (check) => {
  for (let i = 0; i < 100 && !check(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

/**
 * Start a Codex run with two images and wait until both are written.
 * @returns {Promise<{ files: Array<string>, host: import('node:child_process').ChildProcess, closed: Promise<void> }>}
 */
async function startRun () {
  const before = images();
  const host = spawn(process.execPath, [HOST], { env: { PATH: process.env.PATH, HOME: home, MARGIN_ACCOUNTS_HOME: home, MARGIN_CODEX_BIN: codex }, stdio: ['pipe', 'pipe', 'ignore'] });
  running.add(host);
  const closed = new Promise((resolve) => host.on('close', resolve));
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  const body = Buffer.from(JSON.stringify({ type: 'run', chain: [{ provider: 'chatgpt', model: 'm', effort: 'low' }], system: 's', content: [image, image, { type: 'text', text: 'q' }], sessions: {}, transcript: [], browserTools: [] }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  host.stdin.write(Buffer.concat([header, body]));
  const added = () => images().filter((name) => !before.includes(name));
  await until(() => added().length === 2);

  return { files: added(), host, closed };
}

afterEach(() => {
  running.forEach((host) => host.kill('SIGKILL'));
  running.clear();
  rmSync(workDir, { recursive: true, force: true });
});
after(() => rmSync(home, { recursive: true, force: true }));

test('a stopped run removes its images', async () => {
  const run = await startRun();
  assert.equal(run.files.length, 2);
  run.host.stdin.end();
  await run.closed;
  assert.deepEqual(images(), []);
});

test('a run ended by a signal removes its images', async () => {
  const run = await startRun();
  run.host.kill('SIGTERM');
  await run.closed;
  assert.deepEqual(images(), []);
});

test('a stopped run keeps the images of a run that goes on, and every file it did not write', async () => {
  mkdirSync(workDir, { recursive: true });
  const others = ['image-1-0.png', 'image-note.txt'];
  others.forEach((name) => writeFileSync(join(workDir, name), 'x'));
  const first = await startRun();
  const second = await startRun();
  first.host.stdin.end();
  await first.closed;
  assert.deepEqual(images(), [...others, ...second.files].sort());
  second.host.stdin.end();
  await second.closed;
  assert.deepEqual(images(), others);
});
