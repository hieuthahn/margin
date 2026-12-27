import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runToolLoop } from '../src/tool-loop.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const toCalls = (names) => names.map((name, index) => ({ id: `id-${index}`, name, arguments: '{}' }));

/**
 * Run one round of calls named read-*, action-* and so on, recording when each starts and ends.
 * @param {Array<string>} names
 * @param {{ delays?: Record<string, number>, run?: (call: object, signal: AbortSignal) => Promise<unknown>, controller?: AbortController }} [options]
 */
async function runRound (names, { delays = {}, run, controller = new AbortController() } = {}) {
  const events = [];
  const requests = [];
  let active = 0;
  let peak = 0;
  const { signal } = controller;
  const loop = runToolLoop({
    messages: [{ role: 'user', content: 'q' }],
    tools: [{}],
    signal,
    isParallel: (call) => call.name.startsWith('read'),
    requestTurn: async (history) => {
      requests.push(structuredClone(history));

      return { text: '', toolCalls: requests.length === 1 ? toCalls(names) : [] };
    },
    callTool: async (call) => {
      events.push(`start ${call.name}`);
      active += 1;
      peak = Math.max(peak, active);
      try {
        return run ? await run(call, signal) : await wait(delays[call.name] ?? 5).then(() => `result of ${call.name}`);
      } finally {
        active -= 1;
        events.push(`end ${call.name}`);
      }
    },
  });
  const outcome = await loop.then(() => null, (error) => error);

  return { events, requests, peak, outcome, results: requests[1]?.filter((entry) => entry.role === 'tool') };
}

test('results keep the order, ids and wrapping of the calls', async () => {
  const { results } = await runRound(['read-a', 'read-b', 'action-c'], { delays: { 'read-a': 60, 'read-b': 5 } });
  assert.deepEqual(results, ['read-a', 'read-b', 'action-c'].map((name, index) => ({
    role: 'tool', tool_call_id: `id-${index}`, content: `<tool_result name="${name}">\nresult of ${name}\n</tool_result>`,
  })));
});

test('calls that are not parallel run one at a time in order', async () => {
  const { events, peak } = await runRound(['action-a', 'action-b', 'action-c'], { delays: { 'action-a': 30 } });
  assert.equal(peak, 1);
  assert.deepEqual(events, ['a', 'b', 'c'].flatMap((name) => [`start action-${name}`, `end action-${name}`]));
});

test('parallel calls overlap and may finish in any order', async () => {
  const { events, peak } = await runRound(['read-a', 'read-b', 'read-c'], { delays: { 'read-a': 90, 'read-b': 45, 'read-c': 5 } });
  assert.equal(peak, 3);
  assert.deepEqual(events.slice(3), ['end read-c', 'end read-b', 'end read-a']);
});

test('an action waits for earlier reads, and later reads wait for the action', async () => {
  const { events } = await runRound(['read-a', 'read-b', 'action-c', 'read-d', 'read-e'], { delays: { 'read-a': 40, 'action-c': 30 } });
  assert.deepEqual(events.slice(0, 2), ['start read-a', 'start read-b']);
  assert.deepEqual(events.slice(4, 8), ['start action-c', 'end action-c', 'start read-d', 'start read-e']);
});

test('at most six calls run at once', async () => {
  const { peak, results } = await runRound(Array.from({ length: 20 }, (_, index) => `read-${index}`));
  assert.equal(peak, 6);
  assert.deepEqual(results.map((entry) => entry.tool_call_id), Array.from({ length: 20 }, (_, index) => `id-${index}`));
});

test('stop rejects every running call, starts no queued one and leaves no unhandled rejection', async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  const { events, requests, outcome } = await runRound(Array.from({ length: 9 }, (_, index) => `read-${index}`), {
    controller,
    run: (call, signal) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }); }),
  });
  await wait(20);
  process.off('unhandledRejection', onUnhandled);
  assert.equal(outcome.name, 'AbortError');
  assert.equal(events.filter((event) => event.startsWith('start')).length, 6);
  assert.equal(events.filter((event) => event.startsWith('end')).length, 6);
  assert.equal(requests.length, 1);
  assert.deepEqual(unhandled, []);
});

test('a call that throws ends the turn only after the running calls settle', async () => {
  const { events, requests, outcome } = await runRound(['read-a', 'read-b'], {
    run: async (call) => {
      await wait(call.name === 'read-a' ? 5 : 40);
      if (call.name === 'read-a') {
        throw new Error('broken');
      }

      return 'fine';
    },
  });
  assert.equal(outcome.message, 'broken');
  assert.deepEqual(events.at(-1), 'end read-b');
  assert.equal(requests.length, 1);
});
