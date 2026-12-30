import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

const IDS = ['a', 'b', 'c', 'builtin'];
const stored = {
  providers: IDS.map((id) => ({ id, baseUrl: `https://${id}.test/v1` })),
  providerKeys: Object.fromEntries(IDS.map((id) => [id, 'k'])),
  providerChain: IDS.map((id) => ({ id, enabled: true })),
};
globalThis.location = new URL('chrome-extension://test/panel.html');
globalThis.chrome = {
  runtime: { getManifest: () => ({ permissions: [], optional_permissions: [] }), getURL: (path) => path, id: 'test' },
  permissions: { contains: async () => true },
  storage: { local: { get: async () => structuredClone(stored), set: async () => {} }, session: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {} } },
  i18n: { getUILanguage: () => 'en' },
};
const { streamReply } = await import('../src/llm.js');
const { forgetSlowFailures } = await import('../src/slow-failures.js');

const SLOW = 10_000;
let clock = 0;
let plan = {};

const answer = (text) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`);
const failSlowly = () => {
  clock += SLOW;

  return new Response('{"error":{"message":"down"}}', { status: 503 });
};
const fail = () => new Response('{"error":{"message":"down"}}', { status: 503 });

/**
 * Send one message through a chain and name the providers it asked, in order.
 * @param {Array<string>} ids
 * @param {object} [request]
 * @returns {Promise<string>}
 */
async function ask (ids, request = {}) {
  const from = [];
  const outcome = await streamReply({
    chain: ids.map((provider) => ({ provider, model: provider })),
    providers: ids.map((id) => ({ id, baseUrl: `https://${id}.test/v1` })),
    providerKeys: Object.fromEntries(ids.map((id) => [id, 'k'])),
    system: 's',
    content: 'q',
    transcript: [],
    sessions: {},
    remembersFailures: true,
    signal: new AbortController().signal,
    onText: () => {},
    onEvent: (event) => event.type === 'provider' && from.push(event.provider),
    ...request,
  }).then(() => '', () => '>none');

  return from.join('>') + outcome;
}

beforeEach(() => {
  forgetSlowFailures();
  plan = {};
  mock.method(performance, 'now', () => clock);
  globalThis.fetch = async (url) => {
    const id = new URL(url).hostname.split('.')[0];

    return (plan[id] ?? (() => answer(id)))();
  };
  globalThis.LanguageModel = {
    create: async () => ({ promptStreaming: async function * () { yield 'built in'; }, destroy: () => {} }),
  };
});
afterEach(() => mock.restoreAll());

test('a slow failure puts the next API provider first', async () => {
  plan.a = failSlowly;
  assert.equal(await ask(['a', 'b']), 'a>b');
  assert.equal(await ask(['a', 'b']), 'b');
});

test('no provider is passed over in favour of the built-in model', async () => {
  plan.a = failSlowly;
  assert.equal(await ask(['a', 'builtin']), 'a>builtin');
  plan.a = undefined;
  assert.equal(await ask(['a', 'builtin']), 'a');
});

test('a provider behind the built-in model does not move the ones before it', async () => {
  plan.a = failSlowly;
  assert.equal(await ask(['a', 'builtin', 'b']), 'a>builtin');
  assert.equal(await ask(['a', 'builtin', 'b']), 'a>builtin');
});

test('a slow provider is still asked before the built-in model when the others fail', async () => {
  plan.a = failSlowly;
  assert.equal(await ask(['a', 'b', 'builtin']), 'a>b');
  Object.assign(plan, { a: fail, b: fail });
  assert.equal(await ask(['a', 'b', 'builtin']), 'b>a>builtin');
});

test('a second request does not follow a failure before another provider answered', async () => {
  const held = Promise.withResolvers();
  const reached = Promise.withResolvers();
  Object.assign(plan, { a: failSlowly, b: () => { reached.resolve(); return held.promise; } });
  const first = ask(['a', 'b']);
  await reached.promise;
  Object.assign(plan, { a: undefined, b: undefined });
  assert.equal(await ask(['a', 'b'], { remembersFailures: false }), 'a');
  held.resolve(answer('b'));
  assert.equal(await first, 'a>b');
});

test('a turn that nobody answered leaves an earlier failure as it was', async () => {
  plan.a = failSlowly;
  assert.equal(await ask(['a', 'b']), 'a>b');
  plan.b = fail;
  assert.equal(await ask(['a', 'b']), 'b>a>none');
  Object.assign(plan, { a: undefined, b: undefined });
  assert.equal(await ask(['a', 'b']), 'b');
});

test('a pick, order change or returning network while the slow request waits wins over its failure', async () => {
  plan.a = () => {
    forgetSlowFailures();

    return failSlowly();
  };
  assert.equal(await ask(['a', 'b']), 'a>b');
  plan.a = undefined;
  assert.equal(await ask(['a', 'b']), 'a');
});

test('a pick while the next provider still waits wins over the failure before it', async () => {
  Object.assign(plan, { a: failSlowly, b: () => { forgetSlowFailures(); return answer('b'); } });
  assert.equal(await ask(['a', 'b']), 'a>b');
  assert.equal(await ask(['a', 'b']), 'a>b');
});

test('a provider that failed after the pick is remembered', async () => {
  plan.a = () => {
    forgetSlowFailures();

    return failSlowly();
  };
  plan.b = failSlowly;
  assert.equal(await ask(['a', 'b', 'c']), 'a>b>c');
  assert.equal(await ask(['b', 'c']), 'c');
});

test('a provider that answered another request meanwhile keeps its place', async () => {
  const held = Promise.withResolvers();
  const reached = Promise.withResolvers();
  Object.assign(plan, { a: failSlowly, b: () => { reached.resolve(); return held.promise; } });
  const first = ask(['a', 'b']);
  await reached.promise;
  plan.a = undefined;
  assert.equal(await ask(['a'], { remembersFailures: false }), 'a');
  held.resolve(answer('b'));
  await first;
  assert.equal(await ask(['a', 'b']), 'a');
});

test('an answer of another provider meanwhile does not hide the slow failure', async () => {
  const held = Promise.withResolvers();
  const reached = Promise.withResolvers();
  Object.assign(plan, { a: failSlowly, b: () => { reached.resolve(); return held.promise; } });
  const first = ask(['a', 'b']);
  await reached.promise;
  plan.b = undefined;
  assert.equal(await ask(['b'], { remembersFailures: false }), 'b');
  held.resolve(answer('b'));
  await first;
  assert.equal(await ask(['a', 'b']), 'b');
});
