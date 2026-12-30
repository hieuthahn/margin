import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'margin-output-'));
after(() => rmSync(home, { recursive: true, force: true }));
const HOST = new URL('../native-host/host.mjs', import.meta.url).pathname;
const script = (name, body) => {
  const path = join(home, name);
  writeFileSync(path, `#!${process.execPath}\nconst out = (value) => console.log(JSON.stringify(value));\n${body}`);
  chmodSync(path, 0o755);

  return path;
};
const claude = script('claude', `
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  const event = (value) => out({ type: 'stream_event', event: value });
  event({ type: 'message_start', message: {} });
  event({ type: 'content_block_start', index: 0, content_block: { type: input.includes('tool') ? 'tool_use' : 'thinking' } });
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
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    out({ id, result: method === 'thread/start' ? { thread: { id: 't' } } : {} });
    if (method === 'turn/start') {
      out({ method: 'item/started', params: { item: { id: 'u', type: 'userMessage', content: [] } } });
      if (params.input[0].text.includes('silent')) { out({ method: 'turn/completed', params: { turn: { status: 'completed' } } }); continue; }
      out({ method: 'item/started', params: { item: { id: 'r', type: params.input[0].text.includes('tool') ? 'mcpToolCall' : 'reasoning', server: 's', tool: 't' } } });
      out({ method: 'item/agentMessage/delta', params: { itemId: 'i', delta: 'answer' } });
      out({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    }
  }
});
`);

/**
 * Run one turn through the real native host and list the message types it sends back.
 * @param {'claude' | 'chatgpt'} provider
 * @param {string} content
 * @param {object} [fields] more fields of the panel's message
 * @returns {Promise<Array<object>>}
 */
function run (provider, content, fields = {}) {
  const host = spawn(process.execPath, [HOST], { env: { PATH: process.env.PATH, HOME: home, MARGIN_ACCOUNTS_HOME: home, MARGIN_CLAUDE_BIN: claude, MARGIN_CODEX_BIN: codex } });
  const body = Buffer.from(JSON.stringify({ type: 'run', chain: [{ provider, model: 'm', effort: 'low' }], system: 's', content, sessions: {}, transcript: [], browserTools: [], ...fields }));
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

const typesOf = (messages) => messages.map((message) => message.type).filter((type) => ['output', 'delta', 'done'].includes(type));

for (const provider of ['claude', 'chatgpt']) {
  for (const content of ['thinks', 'calls a tool']) {
    test(`the host says once that ${provider} started its output when it ${content}, without the content`, async () => {
      const messages = await run(provider, content);
      assert.deepEqual(typesOf(messages), ['output', 'delta', 'done'], JSON.stringify(messages));
      assert.deepEqual(messages.find((message) => message.type === 'output'), { type: 'output' });
    });
  }
}

test('the echo of the question is no output', async () => {
  assert.deepEqual(typesOf(await run('chatgpt', 'silent')), []);
});

test('a panel of version 0.2.4 gets the messages it knows, and only the output report on top', async () => {
  const known = ['provider', 'notice', 'activity', 'delta', 'usage', 'model-version', 'fallback', 'confirm-tool', 'done', 'error'];
  for (const provider of ['claude', 'chatgpt']) {
    const messages = await run(provider, 'thinks', { accountOrder: {}, accountsOff: {}, askActions: false });
    assert.deepEqual(messages.filter((message) => !known.includes(message.type)), [{ type: 'output' }], JSON.stringify(messages));
    assert.equal(messages.filter((message) => message.type === 'delta').map((message) => message.text).join(''), 'answer');
    assert.equal(messages.at(-1).type, 'done');
  }
});
