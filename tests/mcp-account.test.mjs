import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { env, json, reset, runTurn, save } from './tool-turn.mjs';

const { toolHash } = await import('../src/mcp-tools.js');
const { mcpAuthProvider, signOutMcp } = await import('../src/mcp-auth.js');
const tools = ['look', 'write'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } }));
const hashes = Object.fromEntries(await Promise.all(tools.map(async (tool) => [tool.name, await toolHash(tool)])));
const mcp = { id: 'm', name: 'm', url: 'https://mcp.test/mcp', readTools: ['look'], actionTools: ['write'], blockedTools: [], enabled: true };
const NOT_RUN = /did not run/;
let accepted = 'first';
let refresh = () => json({ access_token: 'first-again', token_type: 'Bearer', refresh_token: 'r2' });
let onRequest = () => {};
let changedAt = null;

const signIn = (token, verifier) => save({ mcpAuth: { m: { url: mcp.url, client: { client_id: 'c' }, tokens: { access_token: token, refresh_token: 'r', token_type: 'Bearer' }, verifier } } });
const signOut = async () => {
  await signOutMcp(mcp);
  save({});
};
const once = (change) => async () => {
  if (changedAt === null) {
    changedAt = Infinity;
    await change();
    changedAt = env.log.length;
  }
};
const toServer = () => env.log.filter(({ host }) => host === 'mcp.test');
const sentAfterChange = () => env.log.slice(changedAt).filter(({ host }) => host === 'mcp.test').map((entry) => entry.body.method ?? `${entry.http} ${entry.path}`);
const ran = () => toServer().filter(({ body }) => body.method === 'tools/call').map(({ headers }) => headers.get('Authorization'));

/**
 * Answer as an MCP server that accepts one token, refreshes at /token and registers clients.
 * @param {{ path: string, headers: Headers, body: object }} entry
 * @returns {Promise<Response>}
 */
async function answer (entry) {
  await onRequest(entry);
  if (entry.path === '/token') {
    return refresh();
  }
  if (entry.path === '/register') {
    return json({ client_id: 'new', redirect_uris: ['https://test.chromiumapp.org/mcp'] }, 201);
  }
  const { id, method, params } = entry.body;
  if (entry.path !== '/mcp') {
    return json({}, 404);
  }
  if (entry.headers.get('Authorization') !== `Bearer ${accepted}`) {
    return json({}, 401);
  }
  if (method?.startsWith('notifications/')) {
    return new Response(null, { status: 202 });
  }
  const results = {
    initialize: () => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'm', version: '1' } }),
    'tools/list': () => ({ tools }),
    'tools/call': () => ({ content: [{ type: 'text', text: `ran ${params.name}` }] }),
  };

  return results[method] ? json({ jsonrpc: '2.0', id, result: results[method]() }, 200, { 'Mcp-Session-Id': 's1' }) : json({}, 404);
}

after(reset);

beforeEach(async () => {
  await reset();
  accepted = 'first';
  refresh = () => json({ access_token: 'first-again', token_type: 'Bearer', refresh_token: 'r2' });
  onRequest = () => {};
  changedAt = null;
  save({ mcpServers: [mcp], mcpApproved: { m: { url: mcp.url, tools: hashes } } });
  signIn('first', 'v1');
  env.plan['mcp.test'] = answer;
});

const changes = {
  'signed out': signOut,
  'signed in again as someone else': () => { accepted = 'second'; signIn('second', 'v2'); },
};
for (const [name, change] of Object.entries(changes)) {
  test(`an action whose card was open while the user ${name} does not run`, async () => {
    const turn = await runTurn(['m__write'], { onCard: once(change) });
    assert.deepEqual(sentAfterChange(), []);
    assert.match(turn.results[0], NOT_RUN);
    assert.equal(turn.error, '');
  });

  test(`a read asked for before the user ${name} does not run`, async () => {
    const turn = await runTurn(['m__look'], { onAsked: once(change) });
    assert.deepEqual(sentAfterChange(), []);
    assert.match(turn.results[0], NOT_RUN);
  });

  test(`an action does not run when the user ${name} while the tools were listed again`, async () => {
    let lists = 0;
    const stop = once(change);
    onRequest = ({ body }) => (body.method === 'tools/list' && ++lists === 2 ? stop() : undefined);
    const turn = await runTurn(['m__write']);
    assert.deepEqual(sentAfterChange(), []);
    assert.match(turn.results[0], NOT_RUN);
  });

  test(`an action does not run when the user ${name} while the token was refreshed`, async () => {
    const stop = once(change);
    onRequest = ({ path }) => (path === '/token' ? stop() : undefined);
    await runTurn(['m__write'], { onCard: () => { accepted = 'other'; } });
    assert.deepEqual(sentAfterChange(), []);
    assert.deepEqual(ran(), []);
  });

  test(`a provider that takes over after the user ${name} asks the server for nothing`, async () => {
    const turn = await runTurn(['m__write'], { onSilence: once(change) });
    assert.deepEqual(sentAfterChange(), []);
    assert.deepEqual([turn.asked, turn.error], ['a>b', '']);
  });

  test(`the turn after the user ${name} asks the server again`, async () => {
    await runTurn(['m__write'], { onCard: once(change) });
    accepted = name === 'signed out' ? 'none' : 'second';
    const turn = await runTurn(['m__write']);
    assert.notDeepEqual(sentAfterChange(), []);
    assert.deepEqual([ran(), turn.notes], name === 'signed out' ? [[], ['mcp-signin']] : [['Bearer second'], []]);
  });
}

test('a sign-in started in Settings counts only once it is done', async () => {
  const saved = env.stored.mcpAuth.m;
  const provider = mcpAuthProvider(mcp, { interactive: true });
  await provider.saveCodeVerifier('v2');
  assert.deepEqual(env.stored.mcpAuth.m, saved);
  assert.equal(await provider.codeVerifier(), 'v2');
  chrome.identity = { getRedirectURL: () => 'https://test.chromiumapp.org/mcp', launchWebAuthFlow: async () => 'https://test.chromiumapp.org/mcp?state=s&code=c' };
  const signingIn = mcpAuthProvider(mcp, { interactive: true });
  await signingIn.saveCodeVerifier('v2');
  await signingIn.redirectToAuthorization(new URL('https://mcp.test/authorize?state=s'));
  await signingIn.saveTokens({ access_token: 'second' });
  delete chrome.identity;
  assert.deepEqual([env.stored.mcpAuth.m.verifier, env.stored.mcpAuth.m.tokens], ['v2', { access_token: 'second' }]);
});

test('a token another turn refreshed while the card was open lets the action run once', async () => {
  const turn = await runTurn(['m__write'], { onCard: () => { accepted = 'first-again'; signIn('first-again', 'v1'); } });
  assert.match(turn.results[0], /ran write/);
  assert.deepEqual(ran(), ['Bearer first-again']);
});

test('a token that expired while the card was open is refreshed and the action runs once', async () => {
  const turn = await runTurn(['m__write'], { onCard: () => { accepted = 'first-again'; } });
  assert.match(turn.results[0], /ran write/);
  assert.deepEqual(ran(), ['Bearer first-again']);
});

for (const code of ['invalid_grant', 'invalid_client', 'server_error']) {
  test(`a refresh that fails with ${code} asks for a new sign-in, at the start of a turn and after a card`, async () => {
    refresh = () => json({ error: code }, 400);
    const late = await runTurn(['m__write'], { onCard: () => { accepted = 'other'; } });
    assert.match(late.results[0], /needs you to sign in again/);
    signIn('first', 'v3');
    const early = await runTurn([]);
    assert.deepEqual(early.notes, ['mcp-signin']);
  });
}

test('a refresh that fails for a moment does not count as another account', async () => {
  refresh = () => { refresh = () => json({ access_token: 'first-again', token_type: 'Bearer' }); return json({ error: 'server_error' }, 500); };
  const turn = await runTurn(['m__write'], { onCard: () => { accepted = 'first-again'; } });
  assert.match(turn.results[0], /ran write/);
  assert.deepEqual(ran(), ['Bearer first-again']);
});
