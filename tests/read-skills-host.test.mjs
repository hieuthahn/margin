import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const home = mkdtempSync(join(tmpdir(), 'margin-skill-home-'));
after(() => rmSync(home, { recursive: true, force: true }));
const HOST = fileURLToPath(new URL('../native-host/host.mjs', import.meta.url));

const pathOf = (name) => join(home, '.claude', 'skills', name, 'SKILL.md');
const frame = (message) => {
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);

  return Buffer.concat([header, body]);
};

/**
 * Start the real host and return a reader that resolves with its next reply.
 * @returns {{ host: import('node:child_process').ChildProcess, next: () => Promise<object> }}
 */
function startHost () {
  const host = spawn(process.execPath, [HOST], { env: { ...process.env, HOME: home }, stdio: ['pipe', 'pipe', 'inherit'] });
  const replies = (async function * () {
    let pending = Buffer.alloc(0);
    for await (const chunk of host.stdout) {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32LE(0)) {
        const end = 4 + pending.readUInt32LE(0);
        yield JSON.parse(pending.subarray(4, end).toString('utf8'));
        pending = pending.subarray(end);
      }
    }
  }());

  return { host, next: async () => (await replies.next()).value };
}

for (const name of ['one', 'two', 'three']) {
  mkdirSync(join(home, '.claude', 'skills', name), { recursive: true });
  writeFileSync(pathOf(name), `text of ${name}`);
}

test('one host process answers read-skill messages sent after each reply', async () => {
  const { host, next } = startHost();
  for (const name of ['two', 'one', 'three']) {
    host.stdin.write(frame({ type: 'read-skill', path: pathOf(name) }));
    assert.deepEqual(await next(), { type: 'skill', text: `text of ${name}` });
  }
  assert.equal(host.exitCode, null);
  host.stdin.end();
});

test('one host process keeps the order of messages that arrive together and survives an unreadable file', async () => {
  const { host, next } = startHost();
  host.stdin.write(Buffer.concat(['three', 'missing', 'one'].map((name) => frame({ type: 'read-skill', path: pathOf(name) }))));
  assert.deepEqual(await next(), { type: 'skill', text: 'text of three' });
  assert.equal((await next()).type, 'error');
  assert.deepEqual(await next(), { type: 'skill', text: 'text of one' });
  assert.equal(host.exitCode, null);
  host.stdin.end();
});
