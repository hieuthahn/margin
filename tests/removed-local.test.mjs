import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { env, reset, runTurn, save } from './tool-turn.mjs';

const box = { id: 'x', name: 'box', label: 'Box', command: '/bin/box', args: [], readTools: ['look'], actionTools: ['write'], blockedTools: [], instructions: '', enabled: true };
const patch = (values) => save({ browserTools: [{ ...box, ...values }] });
const NOT_RUN = /did not run/;
let started = 0;
let ran = [];
let onList = () => {};
let answers = [];

/**
 * Stand in for the native host, which relays one local server or runs a CLI that asks to use an action.
 * @returns {object} a port
 */
function hostPort () {
  const heard = [];
  const say = (message) => queueMicrotask(() => heard.forEach((listener) => listener(message)));
  const results = {
    initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'box', version: '1' } }),
    'tools/list': () => { onList(); return { tools: ['look', 'write'].map((name) => ({ name, inputSchema: { type: 'object' } })) }; },
    'tools/call': ({ name }) => { ran.push(name); return { content: [{ type: 'text', text: `ran ${name}` }] }; },
  };

  return {
    onMessage: { addListener: (listener) => heard.push(listener) },
    onDisconnect: { addListener: () => {} },
    disconnect: () => {},
    postMessage: ({ type, message, allowed }) => {
      if (type === 'mcp-stdio') {
        started += 1;
      } else if (type === 'mcp' && results[message.method]) {
        say({ type: 'mcp', message: { jsonrpc: '2.0', id: message.id, result: results[message.method](message.params) } });
      } else if (type === 'run') {
        say({ type: 'confirm-tool', id: 1, name: 'Box · write', input: {} });
      } else if (type === 'tool-answer') {
        answers.push(allowed);
        say({ type: 'done', provider: 'claude', model: 'm', sessionId: 's' });
      }
    },
  };
}

beforeEach(async () => {
  await reset();
  Object.assign(env, { port: hostPort });
  save({ browserTools: [box] });
  started = 0;
  ran = [];
  answers = [];
  onList = () => {};
});

const changes = {
  'was removed': () => save({ browserTools: [] }),
  'was turned off': () => patch({ enabled: false }),
  'got another command': () => patch({ command: '/bin/other' }),
};
for (const [name, change] of Object.entries(changes)) {
  test(`a local server that ${name} runs no read and no approved action`, async () => {
    const read = await runTurn(['box__look'], { onAsked: change });
    save({ browserTools: [box] });
    const action = await runTurn(['box__write'], { onCard: change });
    assert.deepEqual(ran, []);
    assert.match(read.results[0], NOT_RUN);
    assert.match(action.results[0], NOT_RUN);
  });
}

test('a local action does not run once actions were turned off while its card was open', async () => {
  const turn = await runTurn(['box__write'], { onCard: () => save({ allowActions: false }) });
  assert.deepEqual(ran, []);
  assert.match(turn.results[0], NOT_RUN);
});

test('a local server runs its tools after an unrelated change', async () => {
  const change = () => patch({ label: 'Renamed', instructions: 'Be kind', readTools: ['look', 'more'] });
  await runTurn(['box__look'], { onAsked: change });
  await runTurn(['box__write'], { onCard: change });
  assert.deepEqual(ran, ['look', 'write']);
  assert.equal(started, 2);
});

test('a CLI is told no when actions or its tool were turned off while the card was open, and yes otherwise', async () => {
  save({ providerChain: [{ id: 'claude', enabled: true }], allowActions: true });
  const run = (onCard) => runTurn([], { onCard }).catch(() => {});
  await run(() => {});
  await run(() => save({ allowActions: false }));
  save({ allowActions: true });
  await run(() => save({ browserTools: [] }));
  assert.deepEqual(answers, [true, false, false]);
});
