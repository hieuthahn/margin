import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { env, json, reset, runTurn, save, sentTo } from './tool-turn.mjs';

const { toolHash } = await import('../src/mcp-tools.js');
const look = { name: 'look', description: 'Look', inputSchema: { type: 'object', properties: {} } };
const mcp = { id: 'm', name: 'm', url: 'https://mcp.test/mcp', readTools: ['look'], actionTools: [], blockedTools: [], enabled: true };
const hook = { id: 'h', name: 'send_note', description: 'Sends a note', inputSchema: '', url: 'https://hook.test/note', method: 'POST', bodyTemplate: '', timeoutSeconds: 5, enabled: true };

/**
 * Answer as an MCP server with one read tool.
 * @param {{ body: object }} entry
 * @returns {Response}
 */
function answer ({ body: { id, method, params } }) {
  const results = {
    initialize: () => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'm', version: '1' } }),
    'tools/list': () => ({ tools: [look] }),
    'tools/call': () => ({ content: [{ type: 'text', text: 'ran look' }] }),
  };

  return results[method] ? json({ jsonrpc: '2.0', id, result: results[method]() }) : new Response(null, { status: method?.startsWith('notifications/') ? 202 : 404 });
}

beforeEach(async () => {
  await reset();
  save({ webhookTools: [hook], mcpServers: [mcp], mcpApproved: { m: { url: mcp.url, tools: { look: await toolHash(look) } } } });
  Object.assign(env.plan, { 'hook.test': () => new Response('noted'), 'mcp.test': answer });
});

after(reset);

const cases = {
  webhook: { call: 'send_note', host: 'hook.test', request: 'POST /note', change: () => save({ webhookTools: [] }), done: /noted/, refused: /did not run/ },
  'MCP server': { call: 'm__look', host: 'mcp.test', request: 'tools/call', change: () => save({ mcpServers: [] }), done: /ran look/, refused: /no tool named/ },
};
for (const [name, { call, host, request, change, done, refused }] of Object.entries(cases)) {
  test(`after the user left a silent provider, a removed ${name} gets no request and the next provider answers`, async () => {
    let before = 0;
    const turn = await runTurn([call], { onSilence: () => { change(); before = sentTo(host).length; } });
    assert.equal(sentTo(host).length, before);
    assert.match(turn.results[0], refused);
    assert.deepEqual([turn.asked, turn.error, turn.notes[0]], ['a>b>b', '', 'left']);
  });

  test(`after the user left a silent provider, a ${name} that stays runs once for the next one`, async () => {
    const turn = await runTurn([call], { onSilence: () => save({ theme: 'dark' }) });
    assert.equal(sentTo(host).filter((entry) => entry === request).length, 1);
    assert.match(turn.results[0], done);
    assert.deepEqual([turn.asked, turn.error, turn.notes[0]], ['a>b>b', '', 'left']);
  });
}
