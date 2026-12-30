import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { env, reset, runTurn, save, sentTo } from './tool-turn.mjs';

const hook = { id: 'h', name: 'send_note', description: 'Sends a note', inputSchema: '', url: 'https://hook.test/note', method: 'POST', bodyTemplate: '', timeoutSeconds: 5, enabled: true };
const patch = (values) => save({ webhookTools: [{ ...hook, ...values }] });
const NOT_RUN = /did not run/;

beforeEach(async () => {
  await reset();
  save({ webhookTools: [hook], webhookHeaders: { h: 'X-Token: one' } });
  Object.assign(env.plan, { 'hook.test': () => new Response('noted'), 'moved.test': () => new Response('noted') });
});

const changes = {
  'was removed': () => save({ webhookTools: [], webhookHeaders: {} }),
  'was turned off': () => patch({ enabled: false }),
  'got another address': () => patch({ url: 'https://moved.test/note' }),
  'got another header': () => save({ webhookHeaders: { h: 'X-Token: two' } }),
};
for (const [name, onCard] of Object.entries(changes)) {
  test(`a webhook that ${name} while its card was open is not called after Allow`, async () => {
    const turn = await runTurn(['send_note'], { onCard });
    assert.deepEqual([sentTo('hook.test'), sentTo('moved.test')], [[], []]);
    assert.match(turn.results[0], NOT_RUN);
    assert.equal(turn.error, '');
    assert.equal(turn.asked, 'a>a');
  });
}

test('a webhook that was removed while the model wrote its call is not called', async () => {
  const turn = await runTurn(['send_note'], { onAsked: changes['was removed'] });
  assert.deepEqual(sentTo('hook.test'), []);
  assert.match(turn.results[0], NOT_RUN);
});

test('settings that cannot be read keep a webhook from being called', async (context) => {
  const turn = await runTurn(['send_note'], { onCard: () => {
    context.mock.method(chrome.storage.local, 'get', async () => { context.mock.restoreAll(); throw new Error('storage is gone'); });
  } });
  assert.deepEqual(sentTo('hook.test'), []);
  assert.match(turn.results[0], NOT_RUN);
  assert.equal(turn.error, '');
});

test('a webhook that did not run lets the next provider answer when the first one fails', async () => {
  env.plan.a = (entry) => (entry.body.messages.some((message) => message.role === 'tool') ? new Response('{}', { status: 503 }) : null);
  const turn = await runTurn(['send_note'], { onCard: changes['was removed'] });
  assert.equal(turn.asked, 'a>a>b');
});

test('a webhook whose description, limit or neighbours changed is still called', async () => {
  const turn = await runTurn(['send_note'], { onCard: () => save({
    webhookTools: [{ ...hook, id: 'other', name: 'other' }, { ...hook, description: 'New', timeoutSeconds: 9 }],
    webhookHeaders: { h: 'X-Token:  one\n', other: 'X: y' }, theme: 'dark',
  }) });
  assert.equal(sentTo('hook.test').length, 1);
  assert.match(turn.results[0], /noted/);
});

test('a webhook is called with the address, header and body its card showed', async () => {
  await runTurn(['send_note']);
  const [entry] = env.log.filter(({ host }) => host === 'hook.test');
  assert.deepEqual([entry.http, entry.path, entry.headers.get('x-token')], ['POST', '/note', 'one']);
});
