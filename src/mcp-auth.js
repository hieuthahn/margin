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
 * Change one server's OAuth state, starting over when the server moved to another URL.
 * @param {{ id: string, url: string }} server
 * @param {(entry: McpAuthEntry) => McpAuthEntry} change
 * @returns {Promise<void>}
 */
async function updateAuth (server, change) {
  await withStorageLock(AUTH_KEY, async () => {
    const all = await loadAuth();
    const current = all[server.id]?.url === server.url ? all[server.id] : { url: server.url };
    all[server.id] = change(current);
    await chrome.storage.local.set({ [AUTH_KEY]: all });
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
 * The stored verifier names the user's sign-in, so a new one is saved only with the tokens it brought.
 * @param {{ id: string, url: string, name: string }} server
 * @param {{ interactive: boolean }} options
 * @returns {import('@modelcontextprotocol/client').OAuthClientProvider & { signedInCode: () => string }}
 */
export function mcpAuthProvider (server, { interactive }) {
  const redirectUrl = chrome.identity?.getRedirectURL('mcp') ?? `https://${chrome.runtime.id}.chromiumapp.org/mcp`;
  let code = '';
  let newVerifier = '';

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
    clientInformation: async () => (await readAuth(server)).client,
    saveClientInformation: (client) => updateAuth(server, (entry) => ({ ...entry, client })),
    tokens: async () => (await readAuth(server)).tokens,
    saveTokens: (tokens) => updateAuth(server, (entry) => ({ ...entry, tokens, ...(code ? { verifier: newVerifier } : {}) })),
    saveCodeVerifier: (verifier) => {
      newVerifier = verifier;
    },
    codeVerifier: () => newVerifier,
    invalidateCredentials: (scope) => updateAuth(server, (entry) => {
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
    }),
    redirectToAuthorization: async (authorizationUrl) => {
      if (!interactive) {
        throw Object.assign(new Error(`${server.name} needs you to sign in again.`), { needsSignIn: true });
      }
      code = await signInWindow(authorizationUrl, redirectUrl);
    },
    signedInCode: () => code,
  };
}
