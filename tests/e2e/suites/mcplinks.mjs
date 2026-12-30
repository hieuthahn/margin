import { failCutRequests } from '../../../src/mcp-stream.js';
import { ok } from '../harness.mjs';
import { mcpTool, startMcpServer } from '../mock-mcp-server.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listeners = new Set();
const store = { allowActions: true };
let storageFails = false;
const set = async (values) => {
  Object.assign(store, values);
  listeners.forEach((listener) => listener(Object.fromEntries(Object.keys(values).map((key) => [key, {}])), 'local'));
  await wait(20);
};
globalThis.chrome = {
  runtime: { id: 'test', getManifest: () => ({ version: '1' }) },
  storage: {
    onChanged: { addListener: (listener) => listeners.add(listener) },
    local: {
      get: async (keys) => {
        if (storageFails) {
          throw new Error('storage refused');
        }

        return Object.fromEntries([keys].flat().filter((key) => key in store).map((key) => [key, structuredClone(store[key])]));
      },
      set,
    },
  },
};
const unhandled = [];
process.on('unhandledRejection', (error) => unhandled.push(error.message));
const longTimers = new Set();
const FIVE_MINUTES = 5 * 60 * 1000;
const { setTimeout: realSetTimeout, clearTimeout: realClearTimeout, fetch: realFetch } = globalThis;
globalThis.setTimeout = (work, ms, ...rest) => {
  const timer = realSetTimeout(work, ms, ...rest);
  if (ms >= 20000) {
    timer.unref();
    longTimers.add(Object.assign(timer, { work, ms }));
  }

  return timer;
};
globalThis.clearTimeout = (timer) => {
  longTimers.delete(timer);
  realClearTimeout(timer);
};
const pass = (duration) => [...longTimers].filter(({ ms }) => ms <= duration).forEach((timer) => {
  clearTimeout(timer);
  timer.work();
});
let answerCall = null;
let answerList = null;
let transportSignal = null;
let calls = 0;
globalThis.fetch = async (input, init) => {
  const message = init?.body && init.method === 'POST' ? JSON.parse(init.body) : {};
  calls += message.method === 'tools/call' ? 1 : 0;
  if (message.method === 'notifications/initialized') {
    transportSignal = init.signal;
  }
  if (message.method === 'tools/list' && answerList) {
    return answerList();
  }

  return message.method === 'tools/call' && answerCall ? answerCall(message) : realFetch(input, init);
};

const { loadMcpHeaders, loadMcpServers, openMcpSession } = await import('../../../src/mcp-tools.js');
const mcp = await startMcpServer('link', { sessions: new Set() });
const { state } = mcp;
const handshakes = () => mcp.count('initialize');
const headers = (text) => set({ mcpHeaders: text ? { link: text } : {} });
const open = async (signal = new AbortController().signal, headerLines = null) => {
  const startedAt = Date.now();
  const session = await openMcpSession(await loadMcpServers(), headerLines ?? await loadMcpHeaders(), { allowActions: true, signal });

  return Object.assign(session, { took: Date.now() - startedAt });
};
const callFirst = (session) => session.call(session.tools[0], {}, () => {}).then(({ text }) => text, (error) => error.message);
const turn = async () => {
  const session = await open();
  const text = session.tools.length ? await callFirst(session) : session.failed[0]?.message;
  await session.close();

  return { text, took: session.took };
};
const reachable = ({ text }) => text.includes('link answered');
const asAction = () => set({ mcpServers: [{ ...mcp.stored, readTools: [], actionTools: ['look'] }] });
const asRead = () => set({ mcpServers: [mcp.stored] });
const hangOn = (method) => { state.onRequest = (message) => { state.hang = message.method === method; }; };
const answerAgain = () => { Object.assign(state, { onRequest: () => {}, hang: false, delay: 0 }); };
/** Tell whether the next turn with the same settings has to connect again. */
const connectsAgain = async () => {
  const before = handshakes();
  const next = await turn();

  return reachable(next) && handshakes() === before + 1;
};

await set({ mcpApproved: { link: mcp.approval() } });
await asRead();
await turn();

for (const [label, answer, lists] of [
  ['an HTTP 400 for wrong arguments', () => new Response('{"jsonrpc":"2.0","id":null,"error":{"code":-32602,"message":"Invalid arguments"}}', { status: 400 }), 2],
  ['an HTTP 404 while the session still lists tools', () => new Response('Not found', { status: 404 }), 2],
  ['a JSON-RPC error that carries status 404', ({ id }) => Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message: 'No such page', data: { status: 404 } } }), 1],
]) {
  calls = 0;
  answerCall = answer;
  const count = handshakes();
  const listed = mcp.count('tools/list');
  const { text } = await turn();
  ok(`${label} does not repeat a read`, calls === 1 && handshakes() === count && mcp.count('tools/list') === listed + lists && !text.includes('answered'), `${calls} calls, ${mcp.count('tools/list') - listed} lists, ${text}`);
}
const badArguments = () => new Response('{"jsonrpc":"2.0","id":null,"error":{"code":-32602,"message":"Invalid arguments"}}', { status: 400 });
for (const [label, answer] of [
  ['an HTTP 502', () => new Response('Bad gateway', { status: 502 })],
  ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
]) {
  const failing = await open();
  answerCall = badArguments;
  answerList = () => {
    answerList = null;

    return answer();
  };
  calls = 0;
  const count = handshakes();
  const text = await callFirst(failing);
  ok(`${label} from the list after a refused read does not repeat it`, calls === 1 && handshakes() === count && text.includes('Invalid arguments'), `${calls} calls, ${handshakes() - count} handshakes, ${text}`);
  answerCall = null;
  await failing.close();
}
await turn();

let session = await open();
state.sessions.clear();
let count = handshakes();
state.ran.length = 0;
const texts = await Promise.all(Array.from({ length: 6 }, () => callFirst(session)));
ok('six reads that lose their session together share one new session', texts.every((text) => text.includes('link answered')) && handshakes() === count + 1 && state.ran.length === 6, `${handshakes() - count} ${texts}`);
state.reply = 'resume';
const slow = callFirst(session);
while (state.ran.length < 7) {
  await wait(2);
}
const { pending } = state;
state.onRequest = ({ method }) => { state.pending = method ? state.pending : pending; };
state.reply = 'json';
state.sessions.clear();
const quick = await callFirst(session);
ok('a read that reconnects does not cut another one in flight', quick.includes('link answered') && (await slow).includes('link answered'), `${quick} | ${await slow}`);
answerAgain();
await session.close();

for (const [kind, choose] of [['read', asRead], ['action', asAction]]) {
  await choose();
  session = await open();
  state.reply = 'cut';
  calls = 0;
  count = handshakes();
  const startedAt = Date.now();
  const lost = await callFirst(session);
  const took = Date.now() - startedAt;
  ok(`a cut stream fails a kept ${kind} call at once and does not repeat it`, calls === 1 && took < 1000 && lost.includes('closed the connection before it answered'), `${calls} calls, ${took} ms, ${lost}`);
  state.reply = 'json';
  const after = await callFirst(session);
  await session.close();
  ok(`the connection still works after a cut ${kind} call`, after.includes('link answered') && handshakes() === count, after);
}
await asRead();
session = await open();
state.reply = 'cut';
const ranBefore = state.ran.length;
const lone = callFirst(session);
while (state.ran.length === ranBefore) {
  await wait(1);
}
state.reply = 'json';
count = handshakes();
const others = await Promise.all(Array.from({ length: 5 }, () => callFirst(session)));
ok('a cut read leaves the reads beside it alone', (await lone).includes('closed the connection') && others.every((text) => text.includes('link answered')) && handshakes() === count, others.join());
await session.close();

await headers('X-Try: streams');
state.keepStreams = true;
for (let i = 0; i < 3; i += 1) {
  await turn();
}
await wait(100);
ok('no answered request keeps its stream open on a kept connection', state.streams === 0, `${state.streams} streams`);
state.keepStreams = false;

const tracked = [];
const failing = failCutRequests({ send: async (message, options) => {
  tracked.push(options);
  throw new Error('HTTP 500');
} });
await failing.send({ jsonrpc: '2.0', id: 7, method: 'tools/call' }).catch(() => {});
let replies = 0;
failing.onmessage = () => { replies += 1; };
tracked[0].onRequestStreamEnd();
ok('a request that failed is no longer tracked', replies === 0, `${replies} replies`);

await headers('X-Try: broken list');
answerList = () => new Response('Broken', { status: 500 });
const broken = await turn();
answerList = null;
ok('a connection whose first tool list fails is closed', broken.text.includes('Broken') && transportSignal.aborted, broken.text);

pass(FIVE_MINUTES);
ok('five idle minutes close the connection', await connectsAgain());

await headers('X-Try: stop');
hangOn('notifications/initialized');
const stop = new AbortController();
const cut = state.aborted;
const stopped = open(stop.signal).then(() => 'opened', () => 'stopped');
while (!state.hang) {
  await wait(5);
}
const stoppedAt = Date.now();
stop.abort();
await stopped;
const stopTook = Date.now() - stoppedAt;
await wait(100);
ok('Stop during the handshake returns at once and closes its request', stopTook < 1000 && state.aborted === cut + 1, `${stopTook} ms, ${state.aborted - cut}`);
answerAgain();
let next = await turn();
ok('the turn after a stopped handshake connects on its own', reachable(next) && next.took < 1000, JSON.stringify(next));

await headers('X-Try: between');
state.delay = 200;
const between = new AbortController();
const sent = state.log.length;
const halted = open(between.signal).catch(() => {});
while (state.log.length === sent) {
  await wait(5);
}
between.abort();
await halted;
await wait(600);
ok('Stop between two steps of the handshake sends no further step', state.log.length === sent + 1, state.log.slice(sent).map((entry) => entry.method).join());
answerAgain();

await headers('X-Try: never');
hangOn('notifications/initialized');
const endless = turn();
while (!state.hang) {
  await wait(5);
}
await wait(50);
pass(20000);
next = await endless;
ok('a handshake that never ends is given up', next.text === 'Request timed out', JSON.stringify(next));
answerAgain();

await headers('X-Try: list');
hangOn('tools/list');
next = await turn();
ok('a server that hangs on its tool list is given up after the timeout', !reachable(next) && next.took < 6000, JSON.stringify(next));
hangOn('tools/list');
next = await turn();
ok('a server that still hangs is given up after the same timeout', !reachable(next) && next.took < 6000, JSON.stringify(next));
answerAgain();
state.delay = 400;
next = await turn();
ok('a slow server is used on the turn after it answers', reachable(next), JSON.stringify(next));
state.delay = 0;
state.hang = true;
next = await turn();
ok('a kept connection that hangs costs one timeout', !reachable(next) && next.took < 6000, JSON.stringify(next));
answerAgain();

const earlier = await loadMcpHeaders();
await headers('X-Try: edited');
session = await open(undefined, earlier);
await wait(50);
await session.close();
await headers('X-Try: list');
ok('a turn that started with outdated settings keeps no connection', await connectsAgain());

await asAction();
session = await open();
state.sessions.clear();
state.onRequest = ({ method }) => method === 'initialize' && headers('X-Try: midway');
const text = await callFirst(session);
answerAgain();
await wait(50);
await session.close();
await headers('X-Try: list');
ok('settings that change during a reconnect stop the call and leave no connection behind', text.includes('did not run') && await connectsAgain(), text);
await asRead();

await turn();
storageFails = true;
await headers('X-Try: list');
storageFails = false;
ok('a storage read that fails is handled and closes the connection', unhandled.length === 0 && await connectsAgain(), unhandled.join());

state.tools = [mcpTool('look', 'Changed.')];
session = await open();
ok('a changed tool is held back', session.tools.length === 0 && session.held.length === 1);
await session.close();
await mcp.stop();
process.exit();
