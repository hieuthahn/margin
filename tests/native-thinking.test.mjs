import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'margin-thinking-'));
after(() => rmSync(home, { recursive: true, force: true }));
const HOST = new URL('../native-host/host.mjs', import.meta.url).pathname;
const script = (name, body) => {
  const path = join(home, name);
  writeFileSync(path, `#!${process.execPath}\nconst out = (value) => console.log(JSON.stringify(value));\n${body}`);
  chmodSync(path, 0o755);

  return path;
};
const claude = script('claude', `
process.stdin.resume();
process.stdin.on('end', () => {
  const event = (value) => out({ type: 'stream_event', event: value });
  event({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } });
  event({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'secret thought' } });
  event({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'more' } });
  event({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'answer' } });
  out({ type: 'result', is_error: false, result: 'answer', session_id: 's' });
});
`);
const codex = script('codex', `
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines) {
    const { id, method } = JSON.parse(line);
    if (id === undefined) continue;
    out({ id, result: method === 'thread/start' ? { thread: { id: 't' } } : {} });
    if (method === 'turn/start') {
      out({ method: 'item/started', params: { item: { id: 'r', type: 'reasoning', summary: [], content: [] } } });
      out({ method: 'item/agentMessage/delta', params: { itemId: 'i', delta: 'answer' } });
      out({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    }
  }
});
`);

/**
 * Run one turn through the real native host and list the message types it sends back.
 * @param {'claude' | 'chatgpt'} provider
 * @returns {Promise<Array<object>>}
 */
function run (provider) {
  const host = spawn(process.execPath, [HOST], { env: { PATH: process.env.PATH, HOME: home, MARGIN_ACCOUNTS_HOME: home, MARGIN_CLAUDE_BIN: claude, MARGIN_CODEX_BIN: codex } });
  const body = Buffer.from(JSON.stringify({ type: 'run', chain: [{ provider, model: 'm', effort: 'low' }], system: 's', content: 'q', sessions: {}, transcript: [], browserTools: [] }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  host.stdin.write(Buffer.concat([header, body]));
  const chunks = [];
  host.stdout.on('data', (chunk) => chunks.push(chunk));

  return new Promise((resolve) => host.on('close', () => {
    let rest = Buffer.concat(chunks);
    const messages = [];
    while (rest.length >= 4) {
      const end = 4 + rest.readUInt32LE(0);
      messages.push(JSON.parse(rest.subarray(4, end)));
      rest = rest.subarray(end);
    }
    resolve(messages);
  }));
}

for (const provider of ['claude', 'chatgpt']) {
  test(`the host says once that ${provider} is thinking, without the thought itself`, async () => {
    const messages = await run(provider);
    const types = messages.map((message) => message.type).filter((type) => ['thinking', 'delta', 'done'].includes(type));
    assert.deepEqual(types, ['thinking', 'delta', 'done'], JSON.stringify(messages));
    assert.deepEqual(messages.find((message) => message.type === 'thinking'), { type: 'thinking' });
  });
}
