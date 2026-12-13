import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { authorizeOpenRouter } from '../src/providers/openrouter-auth.js';

const redirectOrigin = 'https://fixture.chromiumapp.org/';
const apiKey = 'sk-or-v1-fixture';
const failure = { message: 'OpenRouter authorization failed' };

function useBrowser (t, {
  redirect = (callback) => callback + '?code=example%2Bcode',
  exchange = () => Response.json({ key: apiKey, user_id: 'private' }),
} = {}) {
  const launches = [];
  const requests = [];
  globalThis.chrome = {
    identity: {
      getRedirectURL: (path = '') => redirectOrigin + path,
      async launchWebAuthFlow ({ url, interactive }) {
        const callback = new URL(url).searchParams.get('callback_url');
        launches.push({ url, interactive, callback });
        return redirect(callback);
      },
    },
  };
  t.after(() => { delete globalThis.chrome; });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    return exchange();
  });
  return { launches, requests };
}

test('each approval exchanges its own S256 verifier once and returns only the API key', async (t) => {
  const { launches, requests } = useBrowser(t);
  for (const index of [0, 1]) {
    assert.equal(await authorizeOpenRouter(), apiKey);
    const { url, interactive, callback } = launches[index];
    assert.equal(interactive, true);
    assert.equal(new URL(url).origin + new URL(url).pathname, 'https://openrouter.ai/auth');
    assert.ok(callback.startsWith(redirectOrigin));
    const request = requests[index];
    assert.equal(request.url, 'https://openrouter.ai/api/v1/auth/keys');
    const { method, headers, body, redirect, credentials, cache, signal } = request.options;
    assert.equal(method, 'POST');
    assert.equal(new Headers(headers).get('Content-Type'), 'application/json');
    assert.equal(redirect, 'error');
    assert.equal(credentials, 'omit');
    assert.equal(cache, 'no-store');
    assert.ok(signal instanceof AbortSignal);
    const { code_verifier: verifier } = JSON.parse(body);
    assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(JSON.parse(body), { code: 'example+code', code_challenge_method: 'S256', code_verifier: verifier });
    assert.ok(!url.includes(verifier));
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    assert.deepEqual(Object.fromEntries(new URL(url).searchParams), {
      key_label: 'Margin', callback_url: callback, code_challenge: challenge, code_challenge_method: 'S256',
    });
  }
  assert.equal(requests.length, 2);
  assert.notEqual(launches[0].callback, launches[1].callback);
  assert.notEqual(requests[0].options.body, requests[1].options.body);
});

test('simultaneous approvals refuse each other’s callback without exchanging either code', async (t) => {
  const pending = [];
  const { requests } = useBrowser(t, {
    redirect: (callback) => new Promise((resolve) => {
      pending.push({ callback, resolve });
      if (pending.length === 2) {
        pending[0].resolve(pending[1].callback + '?code=other');
        pending[1].resolve(pending[0].callback + '?code=other');
      }
    }),
  });
  await Promise.all([assert.rejects(authorizeOpenRouter(), failure), assert.rejects(authorizeOpenRouter(), failure)]);
  assert.equal(requests.length, 0);
});

for (const [scenario, redirect] of Object.entries({
  cancellation: () => undefined,
  rejection: () => { throw Error('private browser message'); },
  denial: (callback) => callback + '?error=access_denied&code=private',
  'another origin': (callback) => callback.replace('chromiumapp.org', 'chromiumapp.org.invalid') + '?code=private',
  'another path': (callback) => callback + '/other?code=private',
  'a fragment': (callback) => callback + '?code=private#error=denied',
  'missing code': (callback) => callback + '?other=private',
  'empty code': (callback) => callback + '?code=%20',
  'ambiguous code': (callback) => callback + '?code=one&code=two',
})) {
  test('no exchange on ' + scenario, async (t) => {
    const { requests } = useBrowser(t, { redirect });
    await assert.rejects(authorizeOpenRouter(), failure);
    assert.equal(requests.length, 0);
  });
}

for (const [scenario, exchange] of Object.entries({
  'HTTP error': () => Response.json({ key: apiKey }, { status: 403 }),
  'network error': () => { throw Error('private network message'); },
  'malformed response': () => new Response('private data'),
  'missing key': () => Response.json({ user_id: 'private' }),
  'empty key': () => Response.json({ key: ' ' }),
  'invalid key': () => Response.json({ key: 'private\r\nsecond line' }),
  'non-string key': () => Response.json({ key: [apiKey] }),
})) {
  test('refuse ' + scenario + ' without exposing private data or retrying', async (t) => {
    const { requests } = useBrowser(t, { exchange });
    await assert.rejects(authorizeOpenRouter(), failure);
    assert.equal(requests.length, 1);
  });
}

test('a frame opened before granting identity uses its own extension callback', async (t) => {
  const { launches } = useBrowser(t);
  globalThis.chrome.runtime = { id: 'fixture' };
  globalThis.chrome.identity.getRedirectURL = () => undefined;
  await authorizeOpenRouter();
  assert.match(launches[0].callback, /^https:\/\/fixture\.chromiumapp\.org\/openrouter\/[\w-]+$/);
});

test('discarded browser approvals never create a key', async (t) => {
  const { requests } = useBrowser(t);
  await assert.rejects(authorizeOpenRouter(() => false), failure);
  assert.equal(requests.length, 0);
});
