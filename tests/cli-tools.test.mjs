import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { answerClaudeControl, answerTool } from '../native-host/tool-gate.mjs';
import { resolveBrowserTools } from '../native-host/turn-tools.mjs';
import { env, reset, runTurn, save } from './tool-turn.mjs';

const box = { id: 'x', name: 'box', label: 'Box', command: '/bin/sh', args: [], readTools: ['look', 'list'], actionTools: ['write'], blockedTools: [], instructions: 'Be kind', enabled: true };
const other = { ...box, id: 'y', name: 'other', label: 'Other' };
let runs = [];
let answers = [];

/**
 * Stand in for the native host with its own tool code, for a CLI that asks to use the write action of the last tool. It runs no local server for other providers.
 * @returns {object} a port
 */
function hostPort () {
  const heard = [];
  const closed = [];
  const say = (message) => queueMicrotask(() => heard.forEach((listener) => listener(message)));
  const postMessage = async (message) => {
    if (message.type.startsWith('mcp')) {
      queueMicrotask(() => closed.forEach((listener) => listener()));

      return;
    }
    if (message.type === 'tool-answer') {
      answerTool(message);

      return;
    }
    if (message.type === 'ping') {
      onPing();
      say({ type: 'pong', accountSelection: true });

      return;
    }
    runs.push(message);
    const { tools } = resolveBrowserTools({ ...message, allowActions: message.askActions });
    if (tools.some((tool) => tool.actions.length)) {
      const { response } = await answerClaudeControl({ request_id: '1', request: { subtype: 'can_use_tool', tool_name: `mcp__${tools.at(-1).name}__write`, input: {} } }, tools, say);
      answers.push(response.response.behavior);
    }
    say({ type: 'done', provider: 'claude', model: 'm', sessionId: 's' });
  };

  return { postMessage, onMessage: { addListener: (listener) => heard.push(listener) }, onDisconnect: { addListener: (listener) => closed.push(listener) }, disconnect: () => {} };
}
let onPing = () => {};

/**
 * Run a Claude turn that starts with some tools while the settings change before the CLI starts, or while its card is open.
 * @param {Array<object>} browserTools
 * @param {{ onSilence?: () => void, onCard?: () => void }} [on]
 */
async function runClaude (browserTools, on = {}) {
  save({ browserTools, allowActions: true });
  runs = [];
  answers = [];
  await runTurn([], on).catch(() => {});
}

beforeEach(async () => {
  await reset();
  Object.assign(env, { port: hostPort });
  onPing = () => {};
  save({ providerChain: [{ id: 'claude', enabled: true }] });
});

const names = () => runs[0].browserTools.map(({ name }) => name);
const changes = {
  removed: [other],
  'turned off': [{ ...box, enabled: false }, other],
  'given another command': [{ ...box, command: '/bin/ls' }, other],
};
for (const [name, browserTools] of Object.entries(changes)) {
  test(`a CLI that starts after a local tool was ${name} gets the other tools as they were`, async () => {
    save({ providerChain: [{ id: 'a', enabled: true }, { id: 'claude', enabled: true }] });
    await runClaude([box, other], { onSilence: () => save({ browserTools }) });
    assert.deepEqual(names(), ['other']);
    const { id, enabled, ...unchanged } = other;
    assert.deepEqual(runs[0].browserTools[0], unchanged);

    save({ providerChain: [{ id: 'claude', enabled: true }], accountSelection: { claude: ['home'] } });
    onPing = () => save({ browserTools });
    await runClaude([box, other]);
    assert.deepEqual(names(), ['other']);
  });
}

test('a CLI that starts after tools were blocked or actions were turned off gets neither', async () => {
  save({ providerChain: [{ id: 'a', enabled: true }, { id: 'claude', enabled: true }] });
  await runClaude([box], { onSilence: () => save({ browserTools: [{ ...box, readTools: ['list'], blockedTools: ['look'] }], allowActions: false }) });
  assert.deepEqual(runs[0].browserTools[0].readTools, ['list']);
  assert.equal(runs[0].askActions, false);
});

test('a CLI does not start when its local tools cannot be checked', async (context) => {
  save({ accountSelection: { claude: ['home'] } });
  const { get } = chrome.storage.local;
  let reads = 0;
  onPing = () => context.mock.method(chrome.storage.local, 'get', async (keys) => {
    reads += 1;
    if (reads === 2) {
      throw new Error('storage is gone');
    }

    return get(keys);
  });
  await runClaude([box]);
  assert.deepEqual(runs, []);
});

for (const [name, label] of [['a short label', 'Box'], ['no label', ''], ['a label of more than 40 characters', 'A tool with a name that goes on and on and on'], ['a label with a dot', 'Box · one']]) {
  test(`an approved action of a tool with ${name} runs only while the tool stays`, async () => {
    const tool = { ...box, label };
    await runClaude([tool]);
    assert.deepEqual(answers, ['allow']);
    await runClaude([tool], { onCard: () => save({ browserTools: [] }) });
    assert.deepEqual(answers, ['deny']);
  });
}

test('an approved action does not run when one of two tools with the same label was removed', async () => {
  const twin = { ...other, label: 'Box' };
  await runClaude([box, twin], { onCard: () => save({ browserTools: [box] }) });
  assert.deepEqual(answers, ['deny']);
});

test('an approved action of a tool the turn did not start does not run', async () => {
  const { isCliActionLive } = await import('../src/mcp-live.js');
  save({ allowActions: true, browserTools: [box] });
  assert.equal(await isCliActionLive('Unknown · write', [box]), false);
});

for (const [name, accountSelection] of [['with chosen accounts', { claude: ['home'] }], ['without them', {}]]) {
  test(`a CLI ${name} that is turned off while its local tools are read does not start`, async (context) => {
    save({ accountSelection });
    const { get } = chrome.storage.local;
    context.mock.method(chrome.storage.local, 'get', async (keys) => {
      const stored = await get(keys);
      if (String(keys) === 'browserTools,allowActions') {
        save({ providerChain: [{ id: 'claude', enabled: false }] });
      }

      return stored;
    });
    await runClaude([box]);
    assert.deepEqual(runs, []);
  });
}
