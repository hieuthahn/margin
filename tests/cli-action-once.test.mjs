import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { env, reset, runTurn, save } from './tool-turn.mjs';

const box = { id: 'x', name: 'box', label: 'Box', command: '/bin/sh', args: [], readTools: ['look'], actionTools: ['write'], blockedTools: [], instructions: '', enabled: true };
const ASK = { type: 'confirm-tool', id: 1, name: 'Box · write', input: {} };
const LOOK = { type: 'activity', label: 'Box · look' };
const SWITCHED = { type: 'notice', code: 'account-switched', label: 'work' };
let answers = [];
let closed = false;

/**
 * Stand in for the native host: it sends some messages, waits for the answer to each card, then ends as told. It runs no local server for other providers.
 * @param {Array<object>} first
 * @param {(say: (message: object) => void, disconnect: () => void) => void} end
 */
function plan (first, end) {
  env.port = () => {
    const heard = [];
    const left = [];
    const say = (message) => heard.forEach((listener) => listener(message));
    const next = () => queueMicrotask(() => {
      const message = first.shift();
      if (!message) {
        end(say, () => left.forEach((listener) => listener()));

        return;
      }
      say(message);
      if (message !== ASK) {
        next();
      }
    });

    return {
      postMessage: (message) => {
        if (message.type.startsWith('mcp')) {
          queueMicrotask(() => left.forEach((listener) => listener()));
        }
        if (message.type === 'tool-answer') {
          answers.push(message.allowed);
        }
        if (['tool-answer', 'run'].includes(message.type)) {
          next();
        }
      },
      onMessage: { addListener: (listener) => heard.push(listener) },
      onDisconnect: { addListener: (listener) => left.push(listener) },
      disconnect: () => { closed = true; },
    };
  };
}
const fails = (say) => say({ type: 'error', message: 'Claude: broken' });
const disconnects = (say, disconnect) => disconnect();
const answersNow = (say) => say({ type: 'done', provider: 'claude', model: 'm', sessionId: 's' });

beforeEach(async () => {
  await reset();
  answers = [];
  closed = false;
  save({ browserTools: [box], providerChain: [{ id: 'claude', enabled: true }, { id: 'b', enabled: true }] });
});

for (const [name, end, error] of [['reports an error', fails, /^broken$/], ['loses its host', disconnects, /disconnected/]]) {
  test(`a CLI that ${name} after an action the user allowed ends the turn, so the action does not run twice`, async () => {
    plan([ASK, LOOK], end);
    const turn = await runTurn([]);
    assert.deepEqual([answers, turn.asked, turn.notes], [[true], '', []]);
    assert.match(turn.error, error);
  });

  test(`a CLI that ${name} after an action the user declined lets the next provider answer`, async () => {
    plan([ASK], end);
    const turn = await runTurn([], { onCard: () => false });
    assert.deepEqual([answers, turn.asked, turn.error], [[false], 'b', '']);
  });

  test(`a CLI that ${name} after an action the settings no longer allow lets the next provider answer`, async () => {
    plan([ASK], end);
    const turn = await runTurn([], { onCard: () => save({ browserTools: [] }) });
    assert.deepEqual([answers, turn.asked, turn.error], [[false], 'b', '']);
  });

  test(`a CLI that ${name} after it only read lets the next provider answer`, async () => {
    plan([LOOK], end);
    const turn = await runTurn([]);
    assert.deepEqual([answers, turn.asked, turn.error], [[], 'b', '']);
  });
}

test('a CLI that declines one action and runs another ends the turn', async () => {
  let cards = 0;
  plan([ASK, ASK, ASK], fails);
  const turn = await runTurn([], { onCard: () => ++cards === 2 });
  assert.deepEqual([answers, turn.asked, turn.error], [[false, true, false], '', 'broken']);
});

test('the native host does not start again on another account after an action ran', async () => {
  plan([ASK, SWITCHED, ASK], answersNow);
  const turn = await runTurn([]);
  assert.deepEqual([answers, turn.cards, turn.asked, closed], [[true], 1, '', true]);
  assert.match(turn.error, /usage limit after an action ran/);
});

test('another account takes over as long as no action ran', async () => {
  plan([LOOK, SWITCHED, ASK], answersNow);
  const turn = await runTurn([]);
  assert.deepEqual([answers, turn.notes, turn.asked, turn.error], [[true], ['account-switched'], '', '']);
});
