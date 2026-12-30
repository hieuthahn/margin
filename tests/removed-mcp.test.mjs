import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { env, json, reset, runTurn, save, sentTo } from './tool-turn.mjs';

const { toolHash } = await import('../src/mcp-tools.js');
const tools = ['look', 'write'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } }));
const hashes = Object.fromEntries(await Promise.all(tools.map(async (tool) => [tool.name, await toolHash(tool)])));
const mcp = { id: 'm', name: 'm', url: 'https://mcp.test/mcp', readTools: ['look'], actionTools: ['write'], blockedTools: [], enabled: true };
const patch = (values) => save({ mcpServers: [{ ...mcp, ...values }] });
const NOT_RUN = /did not run/;
let changedAt = 0;
let onRequest = () => null;

/**
 * Run a change once and remember how many requests went out before it.
 * @param {() => void} change
 * @returns {() => void}
 */
function once (change) {
  let isDone = false;

  return () => {
    if (!isDone) {
      isDone = true;
      change();
      changedAt = env.log.length;
    }
  };
}

const sentAfterChange = () => env.log.slice(changedAt).filter(({ host }) => !['a.test', 'b.test'].includes(host)).map((entry) => entry.body.method ?? `${entry.http} ${entry.path}`);

/**
 * Answer as an MCP server with one read tool and one action tool.
 * @param {{ http: string, body: object }} entry
 * @returns {Response}
 */
function answer (entry) {
  const own = onRequest(entry);
  if (own) {
    return own;
  }
  const { id, method, params } = entry.body;
  const results = {
    initialize: () => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'm', version: '1' } }),
    'tools/list': () => ({ tools }),
    'tools/call': () => ({ content: [{ type: 'text', text: `ran ${params.name}` }] }),
  };
  if (method?.startsWith('notifications/')) {
    return new Response(null, { status: 202 });
  }

  return results[method] ? json({ jsonrpc: '2.0', id, result: results[method]() }, 200, { 'Mcp-Session-Id': 's1' }) : json({}, 404);
}

beforeEach(async () => {
  await reset();
  onRequest = () => null;
  save({ mcpServers: [mcp], mcpHeaders: { m: 'X-Token: one' }, mcpApproved: { m: { url: mcp.url, tools: hashes } } });
  Object.assign(env.plan, { 'mcp.test': answer, 'moved.test': answer });
});

const changes = {
  'was removed': () => save({ mcpServers: [], mcpHeaders: {} }),
  'was turned off': () => patch({ enabled: false }),
  'got another address': () => patch({ url: 'https://moved.test/mcp' }),
  'got another header': () => save({ mcpHeaders: { m: 'X-Token: two' } }),
};
for (const [name, change] of Object.entries(changes)) {
  test(`a server that ${name} while the model wrote a read call gets nothing more`, async () => {
    const turn = await runTurn(['m__look'], { onAsked: once(change) });
    assert.deepEqual(sentAfterChange(), []);
    assert.match(turn.results[0], NOT_RUN);
    assert.equal(turn.error, '');
  });

  test(`a server that ${name} while the card of an action was open gets nothing after Allow`, async () => {
    const turn = await runTurn(['m__write'], { onCard: once(change) });
    assert.deepEqual(sentAfterChange(), []);
    assert.match(turn.results[0], NOT_RUN);
    assert.equal(turn.error, '');
  });

  test(`a server that ${name} during the handshake gets nothing more`, async () => {
    const stop = once(change);
    onRequest = ({ body }) => { if (body.method === 'initialize') { stop(); } };
    const turn = await runTurn([]);
    assert.deepEqual(sentAfterChange(), []);
    assert.equal(turn.error, '');
  });
}

test('a tool that was blocked, or moved to the actions, while the model wrote its call does not run', async () => {
  for (const lists of [{ readTools: [], blockedTools: ['look'] }, { readTools: [], actionTools: ['look'] }]) {
    patch({});
    const turn = await runTurn(['m__look'], { onAsked: once(() => patch(lists)) });
    assert.deepEqual(sentAfterChange(), []);
    assert.match(turn.results[0], NOT_RUN);
  }
});

test('an action does not run once actions were turned off while its card was open', async () => {
  const turn = await runTurn(['m__write'], { onCard: once(() => save({ allowActions: false })) });
  assert.deepEqual(sentAfterChange(), []);
  assert.match(turn.results[0], NOT_RUN);
});

test('an action does not run when its server was removed while the tools were listed again', async () => {
  let lists = 0;
  const stop = once(changes['was removed']);
  onRequest = ({ body }) => { if (body.method === 'tools/list' && ++lists === 2) { stop(); } };
  const turn = await runTurn(['m__write']);
  assert.deepEqual(sentAfterChange(), []);
  assert.match(turn.results[0], NOT_RUN);
});

test('of many parallel reads, those not sent yet stay unsent once the server was removed', async () => {
  const stop = once(changes['was removed']);
  const full = Promise.withResolvers();
  let calls = 0;
  onRequest = ({ body }) => {
    if (body.method !== 'tools/call') {
      return null;
    }
    calls += 1;
    if (calls === 6) {
      stop();
      full.resolve();
    }

    return full.promise.then(() => json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'ran look' }] } }));
  };
  const turn = await runTurn(Array(8).fill('m__look'));
  assert.equal(calls, 6);
  assert.equal(turn.results.filter((result) => NOT_RUN.test(result)).length, 2);
  assert.equal(turn.results.filter((result) => /ran look/.test(result)).length, 6);
});

test('a lost session is not opened again at a server that was removed', async () => {
  const stop = once(changes['was removed']);
  onRequest = ({ body }) => { if (body.method === 'tools/call') { stop(); return json({}, 404); } return null; };
  const turn = await runTurn(['m__look']);
  assert.deepEqual(sentAfterChange(), []);
  assert.equal(turn.error, '');
});

test('a sign-in is not refreshed for a server that was removed', async () => {
  save({ mcpAuth: { m: { url: mcp.url, client: { client_id: 'c' }, tokens: { access_token: 'at', refresh_token: 'rt', token_type: 'Bearer' } } } });
  const stop = once(changes['was removed']);
  onRequest = ({ body }) => { if (body.method === 'tools/call') { stop(); return json({}, 401); } return null; };
  const turn = await runTurn(['m__look']);
  assert.deepEqual(sentAfterChange(), []);
  assert.equal(turn.error, '');
});

test('a cut answer is not fetched again from a server that was removed', async () => {
  const stop = once(changes['was removed']);
  onRequest = ({ body }) => {
    if (body.method === 'tools/call') {
      stop();

      return new Response('id: e1\nretry: 5\ndata: \n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    }

    return null;
  };
  const turn = await runTurn(['m__look']);
  assert.deepEqual(sentAfterChange(), []);
  assert.match(turn.results[0], /may still have run/);
});

test('settings that cannot be read keep a tool from running, and the turn goes on', async (context) => {
  const turn = await runTurn(['m__write'], { onCard: once(() => {
    context.mock.method(chrome.storage.local, 'get', async () => { context.mock.restoreAll(); throw new Error('storage is gone'); });
  }) });
  assert.deepEqual(sentAfterChange(), []);
  assert.match(turn.results[0], /The call failed: storage is gone/);
  assert.equal(turn.asked, 'a>a');
});

test('an unrelated change lets reads and actions run once each', async () => {
  const change = () => save({ mcpServers: [{ ...mcp, id: 'n', name: 'n', url: 'https://moved.test/mcp' }, { ...mcp, readTools: ['look', 'more'] }], mcpHeaders: { m: 'X-Token:  one', n: 'X: y' }, theme: 'dark' });
  const read = await runTurn(['m__look'], { onAsked: change });
  const action = await runTurn(['m__write'], { onCard: change });
  assert.match(read.results[0], /ran look/);
  assert.match(action.results[0], /ran write/);
  assert.equal(sentTo('mcp.test').filter((method) => method === 'tools/call').length, 2);
});

test('the end of a turn and the end of a connection send no request', async () => {
  await runTurn(['m__look']);
  const { length } = env.log;
  changes['was removed']();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(env.log.length, length);
});
