import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

let stored = {};
let reads = 0;
let readFails = false;
globalThis.location = new URL('chrome-extension://test/panel.html');
globalThis.chrome = {
  runtime: { getManifest: () => ({ permissions: ['nativeMessaging'], optional_permissions: [] }), getURL: (path) => path, id: 'test' },
  permissions: { contains: async () => true },
  storage: {
    local: {
      get: async () => {
        reads += 1;
        if (readFails) {
          throw new Error('storage is gone');
        }

        return structuredClone(stored);
      },
      set: async () => {},
    },
    session: { get: async () => ({}), set: async () => {} },
    onChanged: { addListener: () => {} },
  },
  i18n: { getUILanguage: () => 'en' },
};
const { streamReply } = await import('../src/llm.js');
const { buildChain, loadProviderKeys, loadSettings } = await import('../src/settings.js');
const { forgetSlowFailures } = await import('../src/slow-failures.js');

const IDS = ['a', 'b', 'c'];
const stream = (delta) => new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`);
const answer = () => stream({ content: 'hi' });
const fail = (message) => new Response(JSON.stringify({ error: { message } }), { status: 503 });
let plan = {};
let asked = [];

/**
 * Turn off one provider in the stored order.
 * @param {string} id
 */
function turnOff (id) {
  stored.providerChain.find((step) => step.id === id).enabled = false;
}

/**
 * Remove one provider the way the settings page saves it.
 * @param {string} id
 */
function removeProvider (id) {
  stored.providers = stored.providers.filter((provider) => provider.id !== id);
  stored.providerChain = stored.providerChain.filter((step) => step.id !== id);
  delete stored.providerKeys[id];
}

/**
 * Run one turn with the settings stored now, as the panel does.
 * @param {object} [request]
 * @returns {Promise<{ asked: string, notes: Array<string>, error: string, reads: number }>}
 */
async function runTurn (request = {}) {
  const [settings, providerKeys] = await Promise.all([loadSettings(), loadProviderKeys()]);
  const notes = [];
  asked = [];
  reads = 0;
  const error = await streamReply({
    ...settings,
    chain: buildChain(settings, 'chat'),
    providerKeys,
    system: 's',
    content: 'q',
    transcript: [],
    sessions: {},
    remembersFailures: true,
    signal: new AbortController().signal,
    onText: () => {},
    onEvent: ({ type, from, to }) => ['fallback', 'skipped'].includes(type) && notes.push(`${type} ${from}>${to}`),
    ...request,
  }).then(() => '', (failure) => failure.message);

  return { asked: asked.join('>'), notes, error, reads };
}

beforeEach(() => {
  forgetSlowFailures();
  readFails = false;
  plan = {};
  stored = {
    providers: IDS.map((id) => ({ id, preset: 'custom', label: id, baseUrl: `https://${id}.test/v1`, defaultModel: id, models: [id] })),
    providerKeys: Object.fromEntries(IDS.map((id) => [id, 'k'])),
    providerChain: IDS.map((id) => ({ id, enabled: true })),
  };
  globalThis.fetch = async (url) => {
    const id = new URL(url).hostname.split('.')[0];
    asked.push(id);

    return (plan[id] ?? answer)();
  };
});

const gone = {
  'was removed': () => removeProvider('b'),
  'was turned off': () => turnOff('b'),
  'lost its key': () => { delete stored.providerKeys.b; },
  'got another key': () => { stored.providerKeys.b = 'other'; },
  'got another address': () => { stored.providers[1].baseUrl = 'https://moved.test/v1'; },
};
for (const [name, change] of Object.entries(gone)) {
  test(`a provider that ${name} while the one before it waited is passed over`, async () => {
    plan.a = () => { change(); return fail('a is down'); };
    const turn = await runTurn();
    assert.equal(turn.asked, 'a>c');
    assert.deepEqual(turn.notes, ['fallback a>c']);
  });
}

test('the failed step explains itself when nobody else is left', async () => {
  plan.a = () => { removeProvider('b'); turnOff('c'); return fail('a is down'); };
  const turn = await runTurn();
  assert.equal(turn.asked, 'a');
  assert.deepEqual(turn.notes, []);
  assert.match(turn.error, /503/);
});

test('settings that cannot be read stop the fallback with the error of the failed step', async () => {
  plan.a = () => { readFails = true; return fail('a is down'); };
  const turn = await runTurn();
  assert.equal(turn.asked, 'a');
  assert.deepEqual(turn.notes, []);
  assert.match(turn.error, /503/);
});

test('a new order, model, name or language does not stop the fallback', async () => {
  plan.a = () => {
    stored.providerChain.reverse();
    Object.assign(stored.providers[1], { label: 'Renamed', defaultModel: 'b2', models: ['b2'] });
    Object.assign(stored, { language: '日本語', theme: 'dark', modelOverride: { provider: 'c', model: 'c' } });

    return fail('a is down');
  };
  const turn = await runTurn();
  assert.equal(turn.asked, 'a>b');
  assert.deepEqual(turn.notes, ['fallback a>b']);
});

test('an emptied key field of a provider without a key is no change', async () => {
  delete stored.providerKeys.b;
  plan.a = () => { stored.providerKeys.b = ''; return fail('a is down'); };
  assert.equal((await runTurn()).asked, 'a>b');
});

test('a provider removed before its request starts is not asked and not named', async () => {
  const settings = await loadSettings();
  const chain = buildChain(settings, 'chat');
  const { providers } = settings;
  const providerKeys = { ...stored.providerKeys };
  removeProvider('a');
  const turn = await runTurn({ chain, providers, providerKeys });
  assert.equal(turn.asked, 'b');
  assert.deepEqual(turn.notes, []);
});

test('a slow provider put last is not asked once it was removed', async (context) => {
  let clock = 0;
  context.mock.method(performance, 'now', () => clock);
  plan.a = () => { clock += 10_000; return fail('a is down'); };
  assert.equal((await runTurn()).asked, 'a>b');
  Object.assign(plan, { b: () => { removeProvider('a'); return fail('b is down'); }, c: () => fail('c is down') });
  const turn = await runTurn();
  assert.equal(turn.asked, 'b>c');
  assert.deepEqual(turn.notes, ['skipped a>b', 'fallback b>c']);
});

test('Stop while the settings are read asks nobody else', async () => {
  const controller = new AbortController();
  const { get } = chrome.storage.local;
  plan.a = () => {
    chrome.storage.local.get = async () => { controller.abort(); return get(); };

    return fail('a is down');
  };
  const turn = await runTurn({ signal: controller.signal });
  chrome.storage.local.get = get;
  assert.equal(turn.asked, 'a');
  assert.deepEqual(turn.notes, []);
});

/**
 * Stand in for the native host, failing every ChatGPT run and answering every Claude one.
 * @param {() => void} [onFail]
 * @returns {Array<object>} the runs it receives
 */
function fakeHost (onFail = () => {}) {
  const sent = [];
  chrome.runtime.connectNative = () => {
    const listeners = [];

    return {
      onMessage: { addListener: (listener) => listeners.push(listener) },
      onDisconnect: { addListener: () => {} },
      disconnect: () => {},
      postMessage: (message) => {
        sent.push(message);
        const failed = message.chain[0].provider === 'chatgpt';
        if (failed) {
          onFail();
        }
        queueMicrotask(() => listeners.forEach((listener) => listener(failed ? { type: 'error', message: 'down' } : { type: 'done', provider: 'claude' })));
      },
    };
  };

  return sent;
}

test('a CLI kept on by the settings of an old version is still asked', async () => {
  stored = { providerMode: 'auto' };
  const sent = fakeHost();
  await runTurn();
  assert.deepEqual(sent.map((message) => message.chain[0].provider), ['chatgpt', 'claude']);
});

test('a CLI turned off while the one before it waited is not asked', async () => {
  stored = { providerChain: [{ id: 'chatgpt', enabled: true }, { id: 'claude', enabled: true }] };
  const sent = fakeHost(() => turnOff('claude'));
  assert.equal((await runTurn()).error, 'down');
  assert.deepEqual(sent.map((message) => message.chain[0].provider), ['chatgpt']);
});

test('a CLI runs without the account turned off while the one before it waited', async () => {
  stored = { providerChain: [{ id: 'chatgpt', enabled: true }, { id: 'claude', enabled: true }] };
  const sent = fakeHost(() => { stored.accountsOff = { claude: ['work'] }; });
  await runTurn();
  assert.deepEqual(sent[1].accountsOff.claude, ['work']);
});

test('a turn the first provider answers reads the settings once', async () => {
  assert.equal((await runTurn()).reads, 1);
});
