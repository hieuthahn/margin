import { withStorageLock } from './storage-lock.js';

export const AUTH_KEY = 'mcpAuth';

/**
 * @typedef {{
 *   url: string,
 *   client?: object,
 *   tokens?: object,
 *   verifier?: string,
 * }} McpAuthEntry
 */

/**
 * Load the OAuth state of every MCP server, kept apart like API keys because it holds tokens.
 * @returns {Promise<Record<string, McpAuthEntry>>}
 */
async function loadAuth () {
  const stored = await chrome.storage.local.get(AUTH_KEY);

  return stored[AUTH_KEY] ?? {};
}

/**
 * Change one server's stored OAuth state.
 * @param {{ id: string }} server
 * @param {(stored: McpAuthEntry | undefined) => McpAuthEntry | undefined} change returns the same entry to store nothing
 * @returns {Promise<void>}
 */
async function updateAuth (server, change) {
  await withStorageLock(AUTH_KEY, async () => {
    const all = await loadAuth();
    const next = change(all[server.id]);
    if (next !== all[server.id]) {
      await chrome.storage.local.set({ [AUTH_KEY]: { ...all, [server.id]: next } });
    }
  });
}

/**
 * Read one server's OAuth state, empty when it was saved for another URL.
 * @param {{ id: string, url: string }} server
 * @returns {Promise<McpAuthEntry>}
 */
async function readAuth (server) {
  const entry = (await loadAuth())[server.id];

  return entry?.url === server.url ? entry : { url: server.url };
}

/**
 * Tell whether Margin holds tokens for a server.
 * @param {{ id: string, url: string }} server
 * @returns {Promise<boolean>}
 */
export async function hasMcpSignIn (server) {
  return Boolean((await readAuth(server)).tokens);
}

/**
 * Name the sign-in a server's tokens came from: it changes with every sign-in and sign-out, but not when a token refreshes.
 * @param {{ id: string, url: string }} server
 * @returns {Promise<string>}
 */
export async function mcpSignInId (server) {
  const { tokens, verifier = '' } = await readAuth(server);

  return tokens ? `signed-in ${verifier}` : '';
}

/**
 * Name the sign-in stored for a server, whether its tokens still hold or not: only the user changes it, by signing in or out.
 * @param {{ [AUTH_KEY]?: Record<string, McpAuthEntry> }} stored
 * @param {{ id: string, url: string }} server
 * @returns {string}
 */
export function signInOf (stored, server) {
  const entry = stored[AUTH_KEY]?.[server.id];

  return entry?.url === server.url && (entry.tokens || entry.verifier) ? `signed-in ${entry.verifier ?? ''}` : '';
}

/**
 * Name the sign-in an entry holds or last held, which losing its tokens does not change.
 * @param {McpAuthEntry | undefined} entry
 * @returns {string}
 */
function ownerOf (entry) {
  return entry ? JSON.stringify([entry.url, entry.verifier ?? null]) : '';
}

/**
 * Tell whether two token sets are the same.
 * @param {object | undefined} first
 * @param {object | undefined} second
 * @returns {boolean}
 */
function isSameTokens (first, second) {
  return first?.access_token === second?.access_token && first?.refresh_token === second?.refresh_token;
}

/**
 * Read the sign-ins a turn starts with by server id, for assertMcpLive to compare later.
 * @param {Array<{ id: string, url: string }>} servers
 * @returns {Promise<Record<string, string>>}
 */
export async function loadSignIns (servers) {
  const stored = servers.length ? await chrome.storage.local.get(AUTH_KEY) : {};

  return Object.fromEntries(servers.map((server) => [server.id, signInOf(stored, server)]));
}

/**
 * Forget a server's tokens and client registration.
 * @param {{ id: string }} server
 * @returns {Promise<void>}
 */
export async function signOutMcp (server) {
  await withStorageLock(AUTH_KEY, async () => {
    const all = await loadAuth();
    delete all[server.id];
    await chrome.storage.local.set({ [AUTH_KEY]: all });
  });
}

/**
 * Drop the OAuth state of servers that no longer exist.
 * @param {Array<string>} serverIds
 * @returns {Promise<void>}
 */
export async function pruneMcpAuth (serverIds) {
  await withStorageLock(AUTH_KEY, async () => {
    const all = await loadAuth();
    await chrome.storage.local.set({ [AUTH_KEY]: Object.fromEntries(Object.entries(all).filter(([id]) => serverIds.includes(id))) });
  });
}

/**
 * Open the sign-in page in a browser window and return the code it sends back.
 * @param {URL} authorizationUrl
 * @param {string} redirectUrl
 * @returns {Promise<string>}
 */
async function signInWindow (authorizationUrl, redirectUrl) {
  if (!chrome.identity?.launchWebAuthFlow) {
    throw new Error('This browser cannot open the sign-in window for MCP servers.');
  }
  const state = authorizationUrl.searchParams.get('state');
  const answer = new URL(await chrome.identity.launchWebAuthFlow({ url: authorizationUrl.href, interactive: true }));
  if (!answer.href.startsWith(redirectUrl) || answer.searchParams.get('state') !== state) {
    throw new Error('The sign-in answer did not match the request.');
  }
  const code = answer.searchParams.get('code');
  if (!code) {
    throw new Error(answer.searchParams.get('error_description') || answer.searchParams.get('error') || 'The sign-in returned no code.');
  }

  return code;
}

/**
 * Build the SDK's OAuth client for one server; only an interactive one may open a sign-in window.
 * The stored verifier names the user's sign-in, so a new one is saved only with the tokens and the client it belongs to.
 * A client serves the sign-in it first read: once the user signed out or in again, it sees no tokens and stores nothing.
 * @param {{ id: string, url: string, name: string }} server
 * @param {{ interactive: boolean }} options
 * @returns {import('@modelcontextprotocol/client').OAuthClientProvider & { signedInCode: () => string }}
 */
export function mcpAuthProvider (server, { interactive }) {
  const redirectUrl = chrome.identity?.getRedirectURL('mcp') ?? `https://${chrome.runtime.id}.chromiumapp.org/mcp`;
  let code = '';
  let newVerifier = '';
  let isSigningIn = false;
  let owner = null;
  let client;
  let triedTokens;
  const isOwn = (stored) => {
    owner ??= ownerOf(stored);

    return ownerOf(stored) === owner;
  };
  const entryOf = (stored) => (stored?.url === server.url ? stored : { url: server.url });
  const read = async () => {
    const stored = (await loadAuth())[server.id];

    return isOwn(stored) ? entryOf(stored) : { url: server.url };
  };
  const updateOwn = (change) => updateAuth(server, (stored) => {
    if (!isOwn(stored)) {
      return stored;
    }
    const entry = entryOf(stored);
    const next = change(entry);
    owner = next === entry ? owner : ownerOf(next);

    return next === entry ? stored : next;
  });

  return {
    get redirectUrl () {
      return redirectUrl;
    },
    get clientMetadata () {
      return {
        client_name: 'Margin',
        redirect_uris: [redirectUrl],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      };
    },
    state: () => crypto.randomUUID(),
    clientInformation: async () => {
      if (!isSigningIn) {
        ({ client } = await read());
      }

      return client;
    },
    saveClientInformation: (saved) => {
      client = saved;

      return updateOwn((entry) => ({ ...entry, client: saved }));
    },
    // The SDK passes a context only when it is about to refresh, not when it reads the token for a request.
    tokens: async (context) => {
      const { tokens } = await read();
      if (context) {
        triedTokens = tokens;
      }

      return tokens;
    },
    saveTokens: (tokens) => {
      if (isSigningIn) {
        isSigningIn = false;
        const entry = { url: server.url, client, tokens, verifier: newVerifier };
        owner = ownerOf(entry);

        return updateAuth(server, () => entry);
      }

      // The SDK also saves the token it just read, to add its issuer.
      return updateOwn((entry) => (isSameTokens(tokens, triedTokens) && !isSameTokens(entry.tokens, triedTokens) ? entry : { ...entry, tokens }));
    },
    saveCodeVerifier: (verifier) => {
      newVerifier = verifier;
    },
    codeVerifier: () => newVerifier,
    invalidateCredentials: (scope) => {
      if (scope === 'all' || scope === 'client') {
        client = undefined;
      }

      return updateOwn((entry) => {
        if (entry.tokens && !isSameTokens(entry.tokens, triedTokens)) {
          return entry;
        }
        const next = { ...entry };
        if (scope === 'all' || scope === 'tokens') {
          delete next.tokens;
        }
        if (scope === 'all' || scope === 'client') {
          delete next.client;
        }
        if (scope === 'all' || scope === 'verifier') {
          delete next.verifier;
        }

        return next;
      });
    },
    redirectToAuthorization: async (authorizationUrl) => {
      if (!interactive) {
        throw Object.assign(new Error(`${server.name} needs you to sign in again.`), { needsSignIn: true });
      }
      code = await signInWindow(authorizationUrl, redirectUrl);
      isSigningIn = true;
    },
    signedInCode: () => code,
  };
}
