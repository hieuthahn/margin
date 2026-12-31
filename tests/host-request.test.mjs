import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { event } from './fake-chrome.mjs';

let ports = [];
let connect;
globalThis.location = new URL('chrome-extension://test/options.html');
Object.assign(globalThis.chrome, { i18n: { getUILanguage: () => 'en' } });
Object.assign(globalThis.chrome.runtime, {
  getManifest: () => ({ permissions: ['nativeMessaging'] }),
  connectNative: () => connect(),
});
const { requestHost } = await import('../src/host-request.js');
const llm = await import('../src/llm.js');

/**
 * Open a port that records what it was sent and lets the test answer.
 * @returns {object}
 */
function openPort () {
  const port = { sent: [], closed: 0, error: null, onMessage: event(), onDisconnect: event(), postMessage: (message) => port.sent.push(message), disconnect: () => { port.closed++; } };
  ports.push(port);

  return port;
}

const drop = (port, message) => {
  port.error = message ? { message } : null;
  port.onDisconnect.dispatch(port);
};

beforeEach(() => {
  ports = [];
  connect = openPort;
});

test('a single request posts once, resolves with the reply and closes the port', async () => {
  const reply = requestHost({ type: 'list-skills' }, 'skills');
  ports[0].onMessage.dispatch({ type: 'skills', skills: [] });
  assert.deepEqual(await reply, { type: 'skills', skills: [] });
  assert.deepEqual([ports[0].sent, ports[0].closed], [[{ type: 'list-skills' }], 1]);
});

test('a single request rejects with the host error, a bad reply and a closed host', async () => {
  const failures = [[(port) => port.onMessage.dispatch({ type: 'error', message: 'no file' }), /^Error: no file$/], [(port) => port.onMessage.dispatch({ type: 'odd' }), /unexpected reply/], [(port) => drop(port), /disconnected/], [(port) => drop(port, 'Native host has exited.'), /install\.sh/], [(port) => drop(port, 'Specified native messaging host not found.'), /host not found/]];
  for (const [fail, expected] of failures) {
    const reply = requestHost({ type: 'list-skills' }, 'skills');
    fail(ports.at(-1));
    await assert.rejects(reply, expected);
  }
});

test('a ping gives up after 4 seconds and a model list keeps waiting', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const ping = requestHost({ type: 'ping' }, 'pong');
  const models = requestHost({ type: 'list-models' }, 'models');
  context.mock.timers.tick(4000);
  await assert.rejects(ping, { name: 'TimeoutError' });
  assert.deepEqual(ports.map((port) => port.closed), [1, 0]);
  context.mock.timers.tick(600_000);
  ports[1].onMessage.dispatch({ type: 'models' });
  assert.deepEqual(await models, { type: 'models' });
});

test('local skills are read one after another over one port', async () => {
  const texts = llm.readLocalSkills(['/b', '/a', '/c']);
  const [port] = ports;
  assert.deepEqual(port.sent.map(({ path }) => path), ['/b']);
  port.onMessage.dispatch({ type: 'skill', text: 'B' });
  assert.deepEqual(port.sent.map(({ path }) => path), ['/b', '/a']);
  port.onMessage.dispatch({ type: 'skill', text: '' });
  assert.equal(port.closed, 0);
  port.onMessage.dispatch({ type: 'skill', text: 'C' });
  assert.deepEqual(await texts, ['B', '', 'C']);
  assert.deepEqual([ports.length, port.closed], [1, 1]);
});

test('one failed read rejects the whole import and asks for nothing more', async () => {
  const texts = llm.readLocalSkills(['/a', '/b', '/c']);
  ports[0].onMessage.dispatch({ type: 'skill', text: 'A' });
  ports[0].onMessage.dispatch({ type: 'error', message: 'ENOENT' });
  await assert.rejects(texts, /^Error: ENOENT$/);
  assert.deepEqual([ports[0].sent.length, ports[0].closed], [2, 1]);
});

test('a host that exits halfway rejects without the hint to reinstall it', async () => {
  const texts = llm.readLocalSkills(['/a', '/b']);
  ports[0].onMessage.dispatch({ type: 'skill', text: 'A' });
  drop(ports[0], 'Native host has exited.');
  await assert.rejects(texts, /^Error: Native host has exited\.$/);
});

test('a missing host or permission rejects', async () => {
  const texts = llm.readLocalSkills(['/a', '/b']);
  drop(ports[0], 'Specified native messaging host not found.');
  await assert.rejects(texts, (error) => llm.isMissingHost(error));
  connect = () => { throw new Error('refused'); };
  await assert.rejects(llm.readLocalSkills(['/a']), /refused/);
});

test('a host that goes silent rejects 10 seconds after its last reply', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const texts = llm.readLocalSkills(['/a', '/b']);
  const settled = mock.fn();
  texts.catch(settled);
  context.mock.timers.tick(9000);
  ports[0].onMessage.dispatch({ type: 'skill', text: 'A' });
  context.mock.timers.tick(9000);
  await Promise.resolve();
  assert.equal(settled.mock.callCount(), 0);
  context.mock.timers.tick(1000);
  await assert.rejects(texts, { name: 'TimeoutError' });
  assert.equal(ports[0].closed, 1);
});

test('no paths need no host', async () => {
  assert.deepEqual(await llm.readLocalSkills([]), []);
  assert.equal(ports.length, 0);
});
