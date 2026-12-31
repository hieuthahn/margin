import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { env, json, reset, save, sentTo } from './tool-turn.mjs';

const { auth } = await import('@modelcontextprotocol/client');
const { mcpAuthProvider, signOutMcp } = await import('../src/mcp-auth.js');
const { inspectServer } = await import('../src/mcp-tools.js');
const mcp = { id: 'm', name: 'm', url: 'https://mcp.test/mcp' };
const issuer = 'https://mcp.test/';
const stored = () => env.stored.mcpAuth.m;
const entry = (name, verifier = name) => ({ url: mcp.url, client: { client_id: `client-${name}`, issuer }, tokens: { access_token: name, refresh_token: `r-${name}`, token_type: 'Bearer', issuer }, verifier });
const signIn = (name, verifier) => save({ mcpAuth: { ...env.stored.mcpAuth, m: entry(name, verifier) } });
const fresh = (name) => json({ access_token: name, refresh_token: `r-${name}`, token_type: 'Bearer' });
let onToken;

/**
 * Let one client refresh its token, as the SDK does after a 401.
 * @param {ReturnType<typeof mcpAuthProvider>} [provider]
 * @returns {Promise<string>} the outcome or the error message
 */
const refresh = (provider = mcpAuthProvider(mcp, { interactive: false })) => auth(provider, { serverUrl: mcp.url }).catch((error) => error.message);

beforeEach(async () => {
  await reset();
  signIn('old');
  onToken = () => fresh('old-2');
  env.plan['mcp.test'] = async (request) => {
    if (request.path === '/token') {
      return onToken(new URLSearchParams(request.form));
    }

    return request.path === '/register' ? json({ client_id: 'client-registered', redirect_uris: ['https://test.chromiumapp.org/mcp'] }, 201) : json({}, 404);
  };
});

test('a refreshed token is saved for the sign-in it belongs to', async () => {
  assert.equal(await refresh(), 'AUTHORIZED');
  assert.deepEqual(stored(), { ...entry('old'), tokens: { ...entry('old-2').tokens } });
});

const answers = {
  'brings a token': () => fresh('old-2'),
  'is refused': () => json({ error: 'invalid_grant' }, 400),
  'finds its client unknown': () => json({ error: 'invalid_client' }, 400),
  'fails on the server': () => json({ error: 'server_error' }, 500),
};
for (const [name, answer] of Object.entries(answers)) {
  test(`a refresh that ${name} after a sign-out leaves the server signed out`, async () => {
    onToken = async () => { onToken = () => json({ error: 'invalid_grant' }, 400); await signOutMcp(mcp); return answer(); };
    await refresh();
    assert.equal(stored()?.tokens, undefined);
    assert.equal(stored()?.verifier, undefined);
  });

  test(`a refresh that ${name} after another sign-in keeps the newer one whole`, async () => {
    const used = [];
    onToken = async (form) => { used.push(form.get('refresh_token')); await signOutMcp(mcp); signIn('new'); return answer(); };
    await refresh();
    assert.deepEqual(stored(), entry('new'));
    assert.deepEqual(used, ['r-old'], 'the newer token is not spent');
  });
}

test('a client that reads its token again after another sign-in still cannot save an older refresh', async () => {
  const provider = mcpAuthProvider(mcp, { interactive: false });
  onToken = async () => { signIn('new'); await provider.tokens(); return fresh('old-2'); };
  await refresh(provider);
  assert.deepEqual(stored(), entry('new'));
});

test('of two refreshes at once, the refused one keeps the token of the other', async () => {
  const used = [];
  onToken = async (form) => {
    const token = form.get('refresh_token');
    used.push(token);
    if (used.length === 1) {
      const other = refresh();
      await other;

      return json({ error: 'invalid_grant' }, 400);
    }

    return fresh(`${token.slice(2)}-next`);
  };
  assert.equal(await refresh(), 'AUTHORIZED');
  assert.deepEqual(used, ['r-old', 'r-old', 'r-old-next']);
  assert.equal(stored().tokens.access_token, 'old-next-next');
  assert.equal(stored().verifier, 'old');
});

for (const verifier of ['old', undefined]) {
  test(`a refresh that succeeds after another one was refused saves its token${verifier ? '' : ', also without a verifier'}`, async () => {
    save({ mcpAuth: { m: { ...entry('old'), verifier } } });
    let count = 0;
    onToken = async () => {
      if (++count === 1) {
        await refresh();

        return fresh('win');
      }

      return json({ error: 'invalid_grant' }, 400);
    };
    assert.equal(await refresh(), 'AUTHORIZED');
    assert.equal(stored().tokens?.access_token, 'win');
  });
}

test('a refused refresh keeps a newer token its client already sent with a request', async () => {
  const provider = mcpAuthProvider(mcp, { interactive: false });
  let count = 0;
  onToken = async () => {
    if (++count === 1) {
      signIn('old-2', 'old');
      await provider.tokens();

      return json({ error: 'invalid_grant' }, 400);
    }

    return fresh('old-3');
  };
  assert.equal(await refresh(provider), 'AUTHORIZED');
  assert.equal(stored().tokens.access_token, 'old-3');
});

test('a refresh that ends after the server moved keeps the sign-in at the new address', async () => {
  const moved = { ...entry('new'), url: 'https://other.test/mcp', verifier: undefined };
  save({ mcpAuth: { m: { ...entry('old'), verifier: undefined } } });
  onToken = () => { save({ mcpAuth: { m: moved } }); return json({ error: 'invalid_client' }, 400); };
  await refresh();
  assert.deepEqual(stored(), moved);
});

test('of two refreshes at once that both succeed, a working token stays', async () => {
  let count = 0;
  onToken = () => fresh(`both-${++count}`);
  assert.deepEqual(await Promise.all([refresh(), refresh()]), ['AUTHORIZED', 'AUTHORIZED']);
  assert.match(stored().tokens.access_token, /^both-[12]$/);
  assert.equal(stored().verifier, 'old');
});

test('a token from before issuers were stored does not replace one refreshed meanwhile', async () => {
  const { issuer: ignored, ...bare } = entry('old').tokens;
  save({ mcpAuth: { m: { ...entry('old'), tokens: bare } } });
  const provider = mcpAuthProvider(mcp, { interactive: false });
  await provider.tokens({ issuer });
  save({ mcpAuth: { m: { ...entry('old'), tokens: entry('old-2').tokens } } });
  await provider.saveTokens({ ...bare, issuer });
  assert.equal(stored().tokens.access_token, 'old-2');
});

/**
 * Let the sign-in window answer with a code after something else happened.
 * @param {import('node:test').TestContext} t
 * @param {() => void} meanwhile
 */
function answerWindow (t, meanwhile) {
  chrome.identity = { getRedirectURL: () => 'https://test.chromiumapp.org/mcp', launchWebAuthFlow: async ({ url }) => {
    meanwhile();

    return `https://test.chromiumapp.org/mcp?state=${new URL(url).searchParams.get('state')}&code=c`;
  } };
  t.after(() => delete chrome.identity);
}

test('a sign-in that keeps its client is completed after another one was stored meanwhile', async (t) => {
  onToken = (form) => (form.get('grant_type') === 'refresh_token' ? json({ error: 'invalid_grant' }, 400) : fresh('mine'));
  answerWindow(t, () => signIn('other'));
  const provider = mcpAuthProvider(mcp, { interactive: true });
  assert.equal(await auth(provider, { serverUrl: mcp.url }), 'REDIRECT');
  assert.equal(await auth(provider, { serverUrl: mcp.url, authorizationCode: provider.signedInCode() }), 'AUTHORIZED');
  assert.deepEqual([stored().client.client_id, stored().tokens.access_token], ['client-old', 'mine']);
});

test('a server edited while its sign-in window is open is not signed in, and the new address gets nothing', async (t) => {
  save({ mcpAuth: {} });
  onToken = () => fresh('mine');
  const answerOauth = env.plan['mcp.test'];
  env.plan['mcp.test'] = (request) => {
    const { id, method, params } = request.body;
    if (request.path !== '/mcp') {
      return answerOauth(request);
    }
    if (request.headers.get('Authorization') !== 'Bearer mine') {
      return json({}, 401);
    }
    const results = { initialize: () => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'm', version: '1' } }), 'tools/list': () => ({ tools: [] }) };

    return results[method] ? json({ jsonrpc: '2.0', id, result: results[method]() }) : method?.startsWith('notifications/') ? new Response(null, { status: 202 }) : json({}, 404);
  };
  env.plan['other.test'] = () => json({}, 404);
  const edited = { ...mcp, readTools: [], actionTools: [], blockedTools: [], enabled: true };
  answerWindow(t, () => { edited.url = 'https://other.test/mcp'; });
  await assert.rejects(inspectServer(edited, ''));
  assert.deepEqual(sentTo('other.test'), []);
  assert.equal(stored().tokens, undefined);
});

test('a refused refresh with nothing newer forgets the token and asks for a sign-in', async () => {
  onToken = () => json({ error: 'invalid_grant' }, 400);
  assert.match(await refresh(), /needs you to sign in again/);
  assert.equal(stored().tokens, undefined);
});

for (const [name, before] of [['a first', null], ['a repeated', entry('old')], ['a repeated one without a verifier', { ...entry('old'), verifier: undefined }]]) {
  for (const meanwhile of [false, true]) {
    test(`${name} sign-in is saved with its own client${meanwhile ? ', also when another one was stored meanwhile' : ''}`, async (t) => {
      save({ mcpAuth: before ? { m: before } : {} });
      onToken = (form) => (form.get('grant_type') === 'refresh_token' ? json({ error: 'invalid_client' }, 400) : fresh('mine'));
      answerWindow(t, () => meanwhile && signIn('other'));
      const provider = mcpAuthProvider(mcp, { interactive: true });
      assert.equal(await auth(provider, { serverUrl: mcp.url }), 'REDIRECT');
      assert.equal(await auth(provider, { serverUrl: mcp.url, authorizationCode: provider.signedInCode() }), 'AUTHORIZED');
      assert.deepEqual([stored().client.client_id, stored().tokens.access_token, stored().verifier], ['client-registered', 'mine', await provider.codeVerifier()]);
      onToken = () => fresh('mine-2');
      assert.equal(await refresh(provider), 'AUTHORIZED');
      assert.equal(stored().tokens.access_token, 'mine-2');
      onToken = () => { signIn('new'); return fresh('mine-3'); };
      await refresh(provider);
      assert.deepEqual(stored(), entry('new'));
    });
  }
}
