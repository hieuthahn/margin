function base64url (bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function requireToken (value) {
  if (typeof value !== 'string' || !/^[!-~]+$/.test(value)) throw Error('Invalid token');

  return value;
}

async function requestCode (verifier) {
  const path = `openrouter/${crypto.randomUUID()}`;
  const callback = chrome.identity.getRedirectURL(path) ?? `https://${chrome.runtime.id}.chromiumapp.org/${path}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const url = new URL('https://openrouter.ai/auth');
  url.searchParams.set('callback_url', callback);
  url.searchParams.set('key_label', 'Margin');
  url.searchParams.set('code_challenge', base64url(new Uint8Array(digest)));
  url.searchParams.set('code_challenge_method', 'S256');

  const result = await chrome.identity.launchWebAuthFlow({ url: url.href, interactive: true });
  if (!result?.startsWith(callback + '?') || result.includes('#')) throw Error('Invalid callback');
  const { searchParams } = new URL(result);
  const codes = searchParams.getAll('code');
  if (searchParams.has('error') || codes.length !== 1) throw Error('Invalid authorization code');

  return requireToken(codes[0]);
}

export async function authorizeOpenRouter (current = () => true) {
  try {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const code = await requestCode(verifier);
    if (!await current()) throw Error('Discarded approval');
    const response = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error('Key exchange failed');
    const { key } = await response.json();

    return requireToken(key);
  } catch {
    throw Error('OpenRouter authorization failed');
  }
}
