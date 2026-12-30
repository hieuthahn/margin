import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { env, reset, runTurn, save } from './tool-turn.mjs';

let tab = {};
let ran = 0;
Object.assign(chrome, {
  tabs: { query: async () => [tab], get: async () => tab },
  scripting: { executeScript: async ({ args }) => {
    ran += args ? 1 : 0;

    return [{ result: args ? { result: 'paid' } : [{ name: 'pay', description: 'Pay', inputSchema: '{}' }] }];
  } },
});
const { openPageTools } = await import('../src/webmcp.js');

beforeEach(async () => {
  await reset();
  save({ pageTools: true });
  tab = { id: 7, url: 'https://shop.test/cart', active: true };
  ran = 0;
  env.plan.a = (entry) => (entry.body.messages.some((message) => message.role === 'tool') ? new Response('{}', { status: 503 }) : null);
});

const changes = {
  'page tools were turned off': () => save({ pageTools: false }),
  'the page changed': () => { tab = { ...tab, url: 'https://shop.test/other' }; },
};
for (const [name, onCard] of Object.entries(changes)) {
  test(`a page tool that did not run because ${name} lets the next provider answer when the first one fails`, async () => {
    const turn = await runTurn(['page__pay'], { onCard, pageTools: await openPageTools() });
    assert.equal(ran, 0);
    assert.equal(turn.asked, 'a>a>b');
  });
}

test('a page tool that ran ends the turn when the provider fails after it, so it does not run twice', async () => {
  const turn = await runTurn(['page__pay'], { pageTools: await openPageTools() });
  assert.equal(ran, 1);
  assert.equal(turn.asked, 'a>a');
});
