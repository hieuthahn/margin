import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

let stored = {};
const granted = { native: true, blockedOrigins: [] };
globalThis.location = new URL('chrome-extension://test/panel.html');
globalThis.chrome = {
  runtime: { getManifest: () => ({ permissions: ['nativeMessaging'], optional_permissions: [] }), getURL: (path) => path, id: 'test', connectNative: () => {} },
  permissions: { contains: async ({ origins = [], permissions = [] }) => (permissions.length === 0 || granted.native) && !origins.some((origin) => granted.blockedOrigins.some((id) => origin.includes(id))) },
  storage: { local: { get: async () => structuredClone(stored), set: async () => {} }, session: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {} } },
  i18n: { getUILanguage: () => 'en' },
};
const { streamReply } = await import('../src/llm.js');
const { forgetSlowFailures } = await import('../src/slow-failures.js');

const IMAGE = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }, { type: 'text', text: 'q' }];
const TOOL = { id: 't1', name: 'look', description: 'Look.', enabled: true, url: 'https://hook.test/', method: 'GET', inputSchema: '', bodyTemplate: '', timeoutSeconds: 5 };
const encoder = new TextEncoder();
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
let clock = 0;
let plan = {};
let bodies = [];

const line = (delta) => encoder.encode(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
const answer = (text) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`);

/**
 * Answer with headers and the given chunks, then stay silent until the request is aborted.
 * @param {...Uint8Array} chunks
 * @returns {(signal: AbortSignal) => Response}
 */
const silentAfter = (...chunks) => (signal) => new Response(new ReadableStream({
  start (controller) {
    chunks.forEach((chunk) => controller.enqueue(chunk));
    signal.addEventListener('abort', () => controller.error(signal.reason));
  },
}));
const silent = (signal) => new Promise((resolve, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason));
});

/**
 * Start one message and expose its events, so a test can leave a step while it runs.
 * @param {Array<string>} ids
 * @param {object} [request]
 */
function start (ids, request = {}) {
  const events = [];
  const texts = [];
  const controller = new AbortController();
  const providers = request.providers ?? ids.map((id) => ({ id, preset: id === 'claude-api' ? 'anthropic' : 'custom', baseUrl: `https://${id}.test/v1` }));
  const providerKeys = request.providerKeys ?? Object.fromEntries(ids.map((id) => [id, 'k']));
  const { accountSelection, accountsOff } = request;
  stored = { providers, providerKeys, providerChain: ids.map((id) => ({ id, enabled: true })), accountSelection, accountsOff };
  const reply = streamReply({
    chain: ids.map((provider) => ({ provider, model: provider })),
    providers,
    providerKeys,
    system: 's',
    content: 'q',
    transcript: [],
    sessions: {},
    language: 'English',
    remembersFailures: true,
    signal: controller.signal,
    onText: (text) => texts.push(text),
    onEvent: (event) => events.push(event),
    ...request,
  }).then((result) => result.provider, (error) => `error ${error.name}`);
  const asked = () => events.filter((event) => event.type === 'provider').map((event) => event.provider).join('>');
  const step = () => events.findLast((event) => event.type === 'provider');

  return {
    events, texts, controller, reply, asked, step,
    leave: () => step().leave(),
  };
}

beforeEach(() => {
  forgetSlowFailures();
  Object.assign(granted, { native: true, blockedOrigins: [] });
  plan = {};
  bodies = [];
  mock.restoreAll();
  mock.method(performance, 'now', () => clock);
  globalThis.fetch = async (url, { signal, body }) => {
    const id = new URL(url).hostname.split('.')[0];
    bodies.push([id, body]);

    return (plan[id] ?? (() => answer(id)))(signal);
  };
  globalThis.LanguageModel = {
    availability: async () => 'available',
    create: async () => ({ promptStreaming: async function * () { yield 'built in'; }, destroy: () => {} }),
  };
});

for (const [name, wait] of [['never answers', silent], ['sends headers only', silentAfter()]]) {
  test(`leaving a provider that ${name} asks the next one the same question`, async () => {
    plan.a = wait;
    const turn = start(['a', 'b']);
    await settled();
    clock += 60_000;
    await turn.leave();
    assert.equal(await turn.reply, 'b');
    assert.equal(turn.asked(), 'a>b');
    assert.deepEqual(JSON.parse(bodies[0][1]).messages, JSON.parse(bodies[1][1]).messages);
    assert.deepEqual(turn.events.filter((event) => ['left', 'fallback'].includes(event.type)).map(({ type, from, to }) => [type, from, to]), [['left', 'a', 'b']]);
    assert.deepEqual(turn.texts, ['b']);
  });
}

test('text that a provider still sends after the user left it is dropped', async () => {
  plan.a = (signal) => new Response(new ReadableStream({
    start (controller) {
      signal.addEventListener('abort', () => {
        controller.enqueue(line({ content: 'late' }));
        controller.close();
      });
    },
  }));
  const turn = start(['a', 'b']);
  await settled();
  await turn.leave();
  assert.equal(await turn.reply, 'b');
  assert.deepEqual(turn.texts, ['b']);
});

test('leaving twice moves one step', async () => {
  Object.assign(plan, { a: silent, b: silent });
  const turn = start(['a', 'b', 'c']);
  await settled();
  const first = turn.step();
  await first.findNext();
  first.leave();
  first.leave();
  await settled();
  first.leave();
  await settled();
  assert.equal(turn.asked(), 'a>b');
  await turn.leave();
  assert.equal(await turn.reply, 'c');
});

for (const [name, chunk] of [['text', line({ content: 'Hello' })], ['reasoning', line({ reasoning_content: 'Hmm' })], ['OpenRouter reasoning', line({ reasoning: 'Hmm' })], ['a think tag', line({ content: '<think>Hmm' })], ['a tool call', line({ tool_calls: [{ index: 0, id: 'c', function: { name: 'look', arguments: '' } }] })]]) {
  test(`${name} is output, after which the step can no longer be left`, async () => {
    plan.a = silentAfter(chunk);
    const turn = start(['a', 'b']);
    await settled();
    assert.equal(turn.events.filter((event) => event.type === 'output').length, 1);
    await turn.leave();
    await settled();
    assert.equal(turn.asked(), 'a');
    turn.controller.abort();
    assert.equal(await turn.reply, 'error AbortError');
  });
}

test('thinking of an Anthropic model is output', async () => {
  plan['claude-api'] = silentAfter(encoder.encode('data: {"type":"message_start","message":{}}\n\ndata: {"type":"ping"}\n\n'));
  let turn = start(['claude-api', 'b']);
  await settled();
  assert.equal(turn.events.some((event) => event.type === 'output'), false, 'a ping is no output');
  turn.controller.abort();
  await turn.reply;
  plan['claude-api'] = silentAfter(encoder.encode('data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n'));
  turn = start(['claude-api', 'b']);
  await settled();
  assert.equal(turn.events.some((event) => event.type === 'output'), true);
  turn.controller.abort();
  await turn.reply;
});

test('a tool call that arrives with the press keeps the step, and runs once', async () => {
  let release;
  plan.a = (signal) => new Response(new ReadableStream({
    start (controller) {
      signal.addEventListener('abort', () => controller.error(signal.reason));
      release = () => { controller.enqueue(line({ tool_calls: [{ index: 0, id: 'c', function: { name: 'look', arguments: '{}' } }] })); controller.enqueue(encoder.encode('data: [DONE]\n\n')); };
    },
  }));
  const confirmTool = mock.fn(async () => true);
  const turn = start(['a', 'b'], { webhookTools: [TOOL], confirmTool });
  await settled();
  const leaving = turn.leave();
  release();
  await leaving;
  await settled();
  assert.equal(turn.asked(), 'a');
  assert.equal(confirmTool.mock.callCount(), 1);
  turn.controller.abort();
  await turn.reply;
});

test('Stop wins over leaving', async () => {
  plan.a = silent;
  const turn = start(['a', 'b']);
  await settled();
  await turn.step().findNext();
  turn.controller.abort();
  turn.step().leave();
  assert.equal(await turn.reply, 'error AbortError');
  assert.equal(turn.asked(), 'a');
});

test('the provider that was left is passed over next time, once another one answered', async () => {
  plan.a = silent;
  let turn = start(['a', 'b']);
  await settled();
  clock += 60_000;
  await turn.leave();
  await turn.reply;
  turn = start(['a', 'b']);
  assert.equal(await turn.reply, 'b');
  assert.equal(turn.asked(), 'b');
  assert.equal(turn.events.find((event) => event.type === 'skipped').left, true);
});

test('leaving is not remembered when nobody answered, or when a pick came after', async () => {
  Object.assign(plan, { a: silent, b: () => new Response('{}', { status: 400 }) });
  let turn = start(['a', 'b']);
  await settled();
  clock += 60_000;
  await turn.leave();
  assert.match(await turn.reply, /^error/);
  Object.assign(plan, { a: undefined, b: undefined });
  turn = start(['a', 'b']);
  assert.equal(await turn.reply, 'a');
  plan.a = silent;
  turn = start(['a', 'b']);
  await settled();
  clock += 60_000;
  forgetSlowFailures();
  await turn.leave();
  assert.equal(await turn.reply, 'b');
  plan.a = undefined;
  assert.equal(await start(['a', 'b']).reply, 'a');
});

test('only a step the user can use now is offered', async () => {
  plan.a = silent;
  const nextOf = async (ids, request) => {
    const turn = start(ids, request);
    await settled();
    const next = await turn.step().findNext();
    turn.controller.abort();
    await turn.reply;

    return next?.provider ?? null;
  };
  assert.equal(await nextOf(['a']), null, 'no other provider');
  assert.equal(await nextOf(['a', 'b']), 'b');
  granted.blockedOrigins = ['b.test'];
  assert.equal(await nextOf(['a', 'b']), null, 'no site access');
  assert.equal(await nextOf(['a', 'b', 'c']), 'c', 'the one after it');
  assert.equal(await nextOf(['a', 'claude']), 'claude');
  granted.native = false;
  assert.equal(await nextOf(['a', 'claude']), null, 'no native access');
  assert.equal(await nextOf(['a', 'gone'], { providers: [{ id: 'a', baseUrl: 'https://a.test/v1' }] }), null, 'a removed provider');
  assert.equal(await nextOf(['a', 'x'], { providers: [{ id: 'a', baseUrl: 'https://a.test/v1' }, { id: 'x', preset: 'openai', baseUrl: 'https://api.openai.com/v1/' }], providerKeys: { a: 'k' } }), null, 'no key');
  assert.equal(await nextOf(['a', 'x'], { providers: [{ id: 'a', baseUrl: 'https://a.test/v1' }, { id: 'x', preset: 'openai', baseUrl: 'https://proxy.test/v1' }], providerKeys: { a: 'k' } }), 'x', 'a preset behind a proxy of its own needs no key');
  assert.equal(await nextOf(['a', 'builtin']), 'builtin');
  assert.equal(await nextOf(['a', 'builtin'], { content: IMAGE }), null, 'the built-in model reads no images');
  globalThis.LanguageModel.availability = async () => 'downloadable';
  assert.equal(await nextOf(['a', 'builtin']), null, 'the built-in model is not downloaded');
});

test('leaving goes to the offered step, past one the user cannot use', async () => {
  plan.a = silent;
  granted.blockedOrigins = ['b.test'];
  const turn = start(['a', 'b', 'c']);
  await settled();
  await turn.leave();
  assert.equal(await turn.reply, 'c');
  assert.equal(turn.asked(), 'a>c');
});

test('a CLI whose accounts are all off is not offered', async () => {
  plan.a = silent;
  const account = (key, login = true) => ({ key, login });
  const known = async (list) => ({ claude: list });
  const next = async (request) => {
    const turn = start(['a', 'claude'], request);
    await settled();
    const step = await turn.step().findNext();
    turn.controller.abort();
    await turn.reply;

    return step?.provider ?? null;
  };
  assert.equal(await next({ accountSelection: { claude: [] } }), null, 'nothing selected');
  assert.equal(await next({ accountSelection: { claude: ['x', 'y'] }, accountsOff: { claude: ['x', 'y'] } }), null, 'every selected one is off');
  assert.equal(await next({ accountsOff: { claude: ['x', 'y'] }, knownAccounts: () => known([account('x'), account('y')]) }), null, 'every known one is off');
  assert.equal(await next({ accountSelection: { claude: ['x'] }, knownAccounts: () => known([account('x', false)]) }), null, 'the selected one is signed out');
  assert.equal(await next({ accountsOff: { claude: ['x'] }, knownAccounts: () => known([account('x'), account('y')]) }), 'claude', 'one is on');
  assert.equal(await next({ accountsOff: { claude: ['x'] }, knownAccounts: () => null }), 'claude', 'the host was not asked yet');
});

test('a step without its own CLI session gets the page text', async () => {
  const readPage = async () => 'PAGE q';
  plan.a = silent;
  const turn = start(['a', 'b'], { readPage, sessions: { claude: 's' } });
  await settled();
  await turn.leave();
  assert.equal(await turn.reply, 'b');
  assert.deepEqual(bodies.map(([, body]) => JSON.parse(body).messages.at(-1).content), ['PAGE q', 'PAGE q']);
});

test('a step that would miss the page text is not offered, but a fallback still runs without it', async () => {
  plan.a = silent;
  let turn = start(['a', 'b'], { readPage: async () => null });
  await settled();
  assert.equal(await turn.step().findNext(), null);
  turn.controller.abort();
  await turn.reply;
  plan.a = () => new Response('{}', { status: 500 });
  turn = start(['a', 'b'], { readPage: async () => null });
  assert.equal(await turn.reply, 'b');
  assert.equal(JSON.parse(bodies.at(-1)[1]).messages.at(-1).content, 'q');
});

test('nothing is offered once an earlier step may have run a tool', async () => {
  let round = 0;
  const call = new Response(new ReadableStream({ start (controller) { controller.enqueue(line({ tool_calls: [{ index: 0, id: 'c', function: { name: 'nothing', arguments: '{}' } }] })); controller.close(); } }));
  Object.assign(plan, { a: () => (round++ ? new Response('{}', { status: 500 }) : call), b: silent });
  const turn = start(['a', 'b', 'c'], { webhookTools: [TOOL], confirmTool: async () => true });
  await settled();
  await settled();
  assert.equal(turn.asked(), 'a>b');
  assert.equal(await turn.step().findNext(), null);
  assert.equal(turn.step().mayHaveRunTool, true);
  turn.controller.abort();
  await turn.reply;
});

const without = (id) => { stored.providers = stored.providers.filter((item) => item.id !== id); };
const turnedOff = (id) => { stored.providerChain = stored.providerChain.map((step) => (step.id === id ? { ...step, enabled: false } : step)); };
const withNewKey = (id) => { stored.providerKeys = { ...stored.providerKeys, [id]: 'new' }; };

for (const [name, change] of Object.entries({ removed: without, 'turned off': turnedOff, changed: withNewKey })) {
  test(`a provider that was ${name} during the wait is not offered`, async () => {
    plan.a = silent;
    const turn = start(['a', 'b', 'c']);
    await settled();
    change('b');
    assert.equal((await turn.step().findNext()).provider, 'c');
    change('c');
    assert.equal(await turn.step().findNext(), null);
    turn.controller.abort();
    await turn.reply;
  });

  test(`a press on a provider that was ${name} meanwhile keeps the wait when nobody else is left`, async () => {
    let finish;
    plan.a = () => new Promise((resolve) => { finish = () => resolve(answer('a')); });
    const turn = start(['a', 'b']);
    await settled();
    await turn.step().findNext();
    change('b');
    assert.equal(await turn.step().leave(), false);
    finish();
    assert.equal(await turn.reply, 'a');
    assert.deepEqual(bodies.map(([id]) => id), ['a']);
  });
}

test('a press skips the offered provider when it is gone and the one after it cannot be used', async () => {
  plan.a = silent;
  const turn = start(['a', 'b', 'c', 'd']);
  await settled();
  await turn.step().findNext();
  without('b');
  granted.blockedOrigins = ['c.test'];
  await turn.step().leave();
  assert.equal(await turn.reply, 'd');
  assert.deepEqual(bodies.map(([id]) => id), ['a', 'd']);
});

/**
 * Run a change while the press on a later step checks the site access of provider b.
 * @param {() => void} change
 */
const duringAccessCheck = (change) => {
  const { contains } = chrome.permissions;
  mock.method(chrome.permissions, 'contains', async (wanted) => {
    const isGranted = await contains(wanted);
    if (wanted.origins?.some((origin) => origin.includes('b.test'))) {
      change();
    }

    return isGranted;
  });
};

test('a provider turned off while a press checks its site access gets no request', async () => {
  plan.a = silent;
  const turn = start(['a', 'b', 'c']);
  await settled();
  duringAccessCheck(() => turnedOff('b'));
  await turn.leave();
  assert.equal(await turn.reply, 'c');
  assert.deepEqual(bodies.map(([id]) => id), ['a', 'c']);
});

test('the wait goes on when the only other provider is turned off while a press checks its site access', async () => {
  let finish;
  plan.a = () => new Promise((resolve) => { finish = () => resolve(answer('a')); });
  const turn = start(['a', 'b']);
  await settled();
  duringAccessCheck(() => turnedOff('b'));
  assert.equal(await turn.leave(), false);
  finish();
  assert.equal(await turn.reply, 'a');
  assert.deepEqual(bodies.map(([id]) => id), ['a']);
});

test('a provider turned off between the press and its request gets no request', async () => {
  plan.a = silent;
  const events = [];
  const turn = start(['a', 'b', 'c'], { onEvent: (event) => {
    events.push(event);
    if (event.type === 'left') {
      turnedOff('b');
    }
  } });
  await settled();
  await events.find((event) => event.type === 'provider').leave();
  assert.equal(await turn.reply, 'c');
  assert.deepEqual(bodies.map(([id]) => id), ['a', 'c']);
});

test('Stop while the settings are read before a CLI step sends nothing and ends the turn', async () => {
  const sent = [];
  const listeners = { addListener: () => {} };
  mock.method(chrome.runtime, 'connectNative', () => ({ postMessage: (message) => sent.push(message.type), disconnect: () => {}, onMessage: listeners, onDisconnect: listeners }));
  const { get } = chrome.storage.local;
  let release;
  let isHeld = false;
  mock.method(chrome.storage.local, 'get', async (keys) => {
    if (isHeld) {
      await new Promise((resolve) => { release = resolve; });
    }

    return get(keys);
  });
  const turn = start(['claude'], { sessions: { claude: 's' }, readPage: async () => 'PAGE q', onEvent: (event) => { isHeld ||= event.type === 'provider'; } });
  await settled();
  turn.controller.abort();
  release();
  assert.equal(await Promise.race([turn.reply, settled().then(settled).then(() => 'still waiting')]), 'error AbortError');
  assert.deepEqual(sent, []);
});
