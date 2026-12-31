import { TOOL_NAME_PATTERN } from './browser-tools.js';
import { openKeptServer } from './mcp-kept.js';
import { assertMcpLive } from './mcp-live.js';
import { listServerTools } from './mcp-links.js';
import { parseHeaderLines } from './webhook-tools.js';
import { closeReason, connectHost } from './permissions.js';
import { mcpAuthProvider } from './mcp-auth.js';
import { failCutRequests } from './mcp-stream.js';
import { t } from './i18n.js';
import { exposesSecret, hostOf } from './secure-url.js';
import { hideSentSecrets, rememberSentSecrets } from './sent-secrets.js';

export const SERVERS_KEY = 'mcpServers';
export const HEADERS_KEY = 'mcpHeaders';
const APPROVED_KEY = 'mcpApproved';
const RESULT_LIMIT = 8000;
const CHECK_TIMEOUT_MS = 15000;
const TURN_TIMEOUT_MS = 5000;
const LOCAL_TIMEOUT_MS = 20000;

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   url: string,
 *   readTools: Array<string>,
 *   actionTools: Array<string>,
 *   blockedTools: Array<string>,
 *   enabled: boolean,
 *   command?: string,
 *   args?: Array<string>,
 *   instructions?: string,
 * }} McpServer
 */

/**
 * @typedef {{
 *   server: McpServer,
 *   name: string,
 *   description: string,
 *   inputSchema: object,
 *   kind: 'read' | 'action' | 'blocked' | 'unlisted',
 *   hash: string,
 *   status: 'approved' | 'new' | 'changed',
 *   functionName: string,
 * }} McpTool
 */

/**
 * Keep only trimmed string items of a list.
 * @param {unknown} list
 * @returns {Array<string>}
 */
function strings (list) {
  return Array.isArray(list) ? list.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()) : [];
}

/**
 * Fill missing fields of a stored MCP server.
 * @param {Partial<McpServer>} raw
 * @returns {McpServer}
 */
export function normalizeServer (raw) {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? '').trim(),
    url: String(raw.url ?? '').trim(),
    readTools: strings(raw.readTools),
    actionTools: strings(raw.actionTools),
    blockedTools: strings(raw.blockedTools),
    enabled: raw.enabled !== false,
  };
}

/**
 * Load the MCP servers reached over HTTP.
 * @returns {Promise<Array<McpServer>>}
 */
export async function loadMcpServers () {
  const stored = await chrome.storage.local.get(SERVERS_KEY);

  return (stored[SERVERS_KEY] ?? []).map(normalizeServer);
}

/**
 * Persist the MCP servers.
 * @param {Array<McpServer>} servers
 * @returns {Promise<void>}
 */
export async function saveMcpServers (servers) {
  await chrome.storage.local.set({ [SERVERS_KEY]: servers.map(normalizeServer) });
}

/**
 * Load each server's header lines, kept apart like API keys because they often carry tokens.
 * @returns {Promise<Record<string, string>>}
 */
export async function loadMcpHeaders () {
  const stored = await chrome.storage.local.get(HEADERS_KEY);

  return stored[HEADERS_KEY] ?? {};
}

/**
 * Persist each server's header lines.
 * @param {Record<string, string>} headers
 * @returns {Promise<void>}
 */
export async function saveMcpHeaders (headers) {
  await chrome.storage.local.set({ [HEADERS_KEY]: headers });
}

/**
 * Load the approved tool hashes of each server, with the URL they were approved at.
 * @returns {Promise<Record<string, { url: string, tools: Record<string, string> }>>}
 */
async function loadApprovedTools () {
  const stored = await chrome.storage.local.get(APPROVED_KEY);

  return stored[APPROVED_KEY] ?? {};
}

/**
 * Return a server's approved hashes by tool name; a changed URL voids them, since another server may answer there.
 * @param {Awaited<ReturnType<typeof loadApprovedTools>>} approved
 * @param {McpServer} server
 * @returns {Record<string, string>}
 */
function approvedFor (approved, server) {
  const entry = approved[server.id];

  return entry?.url === server.url ? entry.tools : {};
}

/**
 * Approve the current definition of each listed tool, replacing what the server had approved before.
 * @param {McpServer} server
 * @param {Array<McpTool>} tools
 * @returns {Promise<void>}
 */
export async function approveTools (server, tools) {
  const approved = await loadApprovedTools();
  approved[server.id] = { url: server.url, tools: Object.fromEntries(tools.map((tool) => [tool.name, tool.hash])) };
  await chrome.storage.local.set({ [APPROVED_KEY]: approved });
}

/**
 * Drop the approvals of servers that no longer exist.
 * @param {Array<string>} serverIds
 * @returns {Promise<void>}
 */
export async function pruneApprovedTools (serverIds) {
  const approved = await loadApprovedTools();
  await chrome.storage.local.set({ [APPROVED_KEY]: Object.fromEntries(Object.entries(approved).filter(([id]) => serverIds.includes(id))) });
}

/**
 * Return the first problem that would stop a server from being used, or null.
 * @param {Array<McpServer>} servers
 * @returns {{ server: McpServer, problem: 'name' | 'duplicate' | 'url' } | null}
 */
export function findMcpProblem (servers) {
  const seen = new Set();
  for (const server of servers) {
    if (!TOOL_NAME_PATTERN.test(server.name)) {
      return { server, problem: 'name' };
    }
    if (seen.has(server.name)) {
      return { server, problem: 'duplicate' };
    }
    seen.add(server.name);
    if (!server.command && (!URL.canParse(server.url) || !/^https?:$/.test(new URL(server.url).protocol))) {
      return { server, problem: 'url' };
    }
  }

  return null;
}

/**
 * Hash what a model reads about a tool, so a changed description or schema needs approval again.
 * @param {{ name: string, description?: string, inputSchema?: object }} tool
 * @returns {Promise<string>}
 */
export async function toolHash (tool) {
  const text = JSON.stringify({ name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema ?? {} });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));

  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Sort a tool into read, action, blocked or unlisted by the server's lists; a tool on no list stays off until the user lists it.
 * @param {McpServer} server
 * @param {string} name
 * @returns {McpTool['kind']}
 */
export function toolKind (server, name) {
  if (server.blockedTools.includes(name)) {
    return 'blocked';
  }
  if (server.actionTools.includes(name)) {
    return 'action';
  }

  return server.readTools.includes(name) ? 'read' : 'unlisted';
}

/**
 * Sort a browser tool's MCP tool the way the native host does for the CLIs: a tool on no list stays off.
 * @param {McpServer} server
 * @param {string} name
 * @returns {McpTool['kind']}
 */
function localToolKind (server, name) {
  if (server.blockedTools.includes(name)) {
    return 'blocked';
  }
  if (server.actionTools.includes(name)) {
    return 'action';
  }
  return server.readTools.includes(name) ? 'read' : 'unlisted';
}

/**
 * Turn the browser tools a turn may start into MCP servers the native host runs over stdio.
 * @param {Array<{ name: string, label?: string, command: string, args?: Array<string>, readTools?: Array<string>, actionTools?: Array<string>, blockedTools?: Array<string>, instructions?: string }>} tools
 * @returns {Array<McpServer>}
 */
export function localMcpServers (tools) {
  return tools.map((tool) => ({
    ...normalizeServer({ ...tool, id: `local-${tool.name}`, url: '' }),
    command: tool.command,
    args: strings(tool.args),
    instructions: String(tool.instructions ?? '').trim(),
  }));
}

/**
 * Carry one MCP server's JSON-RPC over a native host port that runs the server's command.
 * @param {McpServer} server
 * @returns {import('@modelcontextprotocol/client').Transport & { exitReason: string }}
 */
function nativeTransport (server) {
  let port = null;
  const transport = {
    exitReason: '',
    async start () {
      port = connectHost();
      port.onMessage.addListener((message) => {
        if (message.type === 'mcp') {
          transport.onmessage?.(message.message);
        } else if (message.type === 'mcp-exit') {
          transport.exitReason = message.message;
        }
      });
      port.onDisconnect.addListener(() => {
        transport.exitReason ||= closeReason(port) ?? '';
        transport.onclose?.();
      });
      port.postMessage({ type: 'mcp-stdio', label: server.name, command: server.command, args: server.args });
    },
    async send (message) {
      port.postMessage({ type: 'mcp', message });
    },
    async close () {
      port?.disconnect();
      transport.onclose?.();
    },
  };

  return transport;
}

/**
 * Name a server's tool for the model, which accepts only letters, digits, underscores and hyphens.
 * @param {McpServer} server
 * @param {string} name
 * @returns {string}
 */
function functionName (server, name) {
  return `${server.name}__${name}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
}

/**
 * Build a fetch that adds the user's headers only on requests to the server's own origin and sends no token over plain http.
 * @param {string} serverUrl
 * @param {Record<string, string>} headers
 * @param {() => Promise<void>} [beforeRequest] rejects to keep a request from going out
 * @returns {typeof fetch}
 */
function fetchWithHeadersAt (serverUrl, headers, beforeRequest = async () => {}) {
  const { origin, href } = new URL(serverUrl);

  return async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const merged = new Headers(url.origin === origin ? headers : {});
    new Headers(init.headers).forEach((value, name) => merged.set(name, value));
    if (merged.has('Authorization') && exposesSecret(url.href)) {
      throw new Error(t('error.insecureHeaders', { host: url.host }));
    }

    rememberSentSecrets({ ...(url.origin === origin ? headers : {}), Authorization: merged.get('Authorization') ?? '' });
    // Margin reads no server notifications, and a kept connection would hold this stream open or reopen it every second.
    if (init.method === 'GET' && url.href === href && !merged.has('last-event-id')) {
      return new Response(null, { status: 405 });
    }

    await beforeRequest();

    return fetch(input, { ...init, headers: merged });
  };
}

/**
 * Connect to one server over Streamable HTTP, negotiating the newest protocol it speaks.
 * @param {McpServer} current
 * @param {string} headerLines
 * @param {{ signal: AbortSignal, timeout: number, interactive?: boolean, beforeRequest?: () => Promise<void> }} options aborting the signal closes an HTTP connection
 * @returns {Promise<import('@modelcontextprotocol/client').Client>}
 */
export async function connect (current, headerLines, { signal, timeout, interactive = false, beforeRequest }) {
  // The settings page may edit the server while its sign-in window is open.
  const server = { ...current };
  const { Client, StreamableHTTPClientTransport, UnauthorizedError } = await import('@modelcontextprotocol/client');
  const headers = parseHeaderLines(headerLines);
  if (!server.command && Object.keys(headers).length && exposesSecret(server.url)) {
    throw new Error(t('error.insecureHeaders', { host: hostOf(server.url) }));
  }
  const authProvider = server.command ? null : mcpAuthProvider(server, { interactive });
  const open = async () => {
    // Local servers such as Crest and Playwright speak the 2025 handshake, and some exit on the auto mode's discovery probe.
    const client = new Client({ name: 'margin', version: chrome.runtime.getManifest().version }, { versionNegotiation: { mode: server.command ? 'legacy' : 'auto' } });
    const transport = server.command
      ? nativeTransport(server)
      : new StreamableHTTPClientTransport(new URL(server.url), { authProvider, fetch: fetchWithHeadersAt(server.url, headers, beforeRequest), requestInit: { signal } });
    if (!server.command) {
      signal.throwIfAborted();
      signal.addEventListener('abort', () => transport.close(), { once: true });
    }
    try {
      await client.connect(server.command ? transport : failCutRequests(transport), { timeout, signal });
    } catch (error) {
      await transport.close().catch(() => {});
      throw Object.assign(transport.exitReason ? new Error(transport.exitReason) : error, { transport });
    }

    return client;
  };
  try {
    return await open();
  } catch (error) {
    const code = authProvider?.signedInCode();
    if (!(error instanceof UnauthorizedError) || !code || current.url !== server.url) {
      throw error;
    }
    await error.transport.finishAuth(code);

    return open();
  }
}

/**
 * Describe a server's listed tools with their kind, hash and approval status.
 * @param {McpServer} server
 * @param {Array<{ name: string, description?: string, inputSchema?: object }>} tools
 * @param {Record<string, string>} approved
 * @returns {Promise<Array<McpTool>>}
 */
async function describeTools (server, tools, approved) {
  return Promise.all(tools.map(async (tool) => {
    const hash = await toolHash(tool);
    const known = approved[tool.name];

    return {
      server,
      name: tool.name,
      description: tool.description ?? '',
      inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
      kind: server.command ? localToolKind(server, tool.name) : toolKind(server, tool.name),
      hash,
      status: server.command || known === hash ? 'approved' : known ? 'changed' : 'new',
      functionName: functionName(server, tool.name),
    };
  }));
}

/**
 * Connect to a server once and list its tools, for the settings page's review.
 * @param {McpServer} server
 * @param {string} headerLines
 * @returns {Promise<Array<McpTool>>}
 */
export async function inspectServer (server, headerLines) {
  const options = { signal: new AbortController().signal, timeout: CHECK_TIMEOUT_MS, interactive: true };
  const client = await connect(server, headerLines, options);
  try {
    const tools = await listServerTools(client, { signal: options.signal, timeout: options.timeout });

    return await describeTools(server, tools, approvedFor(await loadApprovedTools(), server));
  } finally {
    await client.close().catch(() => {});
  }
}

/**
 * Turn an MCP tool result into text for the model, cut to a size it can read.
 * @param {{ content?: Array<{ type: string, text?: string }>, isError?: boolean }} result
 * @returns {string}
 */
function resultText (result) {
  const text = hideSentSecrets((result.content ?? []).map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n'));
  const capped = text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}\n[cut at ${RESULT_LIMIT} characters]` : text;

  return result.isError ? `The tool reported an error:\n${capped}` : capped;
}

/**
 * Open a server for one turn: a local one starts its own process, an HTTP one uses the connection kept from earlier turns.
 * @param {McpServer} server
 * @param {string} headerLines
 * @param {AbortSignal} signal
 * @param {string} [signIn] the one the turn started with
 * @returns {ReturnType<typeof openKeptServer>}
 */
async function openServer (server, headerLines, signal, signIn) {
  if (!server.command) {
    return openKeptServer(server, headerLines, { signal, timeout: TURN_TIMEOUT_MS, signIn });
  }
  await assertMcpLive(server, headerLines);
  const options = { signal, timeout: LOCAL_TIMEOUT_MS };
  const client = await connect(server, headerLines, options);
  const close = () => client.close().catch(() => {});
  const call = async (tool, args, onSend) => {
    await assertMcpLive(server, headerLines, { tool });
    onSend();

    return client.callTool({ name: tool.name, arguments: args }, { signal });
  };
  try {
    return { tools: await listServerTools(client, options), call, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * Open every enabled server for one turn; tools that are blocked, unlisted, unapproved or changed stay out.
 * @param {Array<McpServer>} servers
 * @param {Record<string, string>} headers
 * @param {{ allowActions: boolean, signal: AbortSignal, signIns?: Record<string, string> }} options
 * @returns {Promise<{
 *   tools: Array<McpTool>,
 *   held: Array<McpTool>,
 *   failed: Array<{ server: McpServer, message: string, signIn: boolean }>,
 *   instructions: Array<string>,
 *   call: (tool: McpTool, args: Record<string, unknown>, onSend: () => void) => Promise<{ text: string, failed: boolean }>,
 *   close: () => Promise<void>,
 * }>}
 */
export async function openMcpSession (servers, headers, { allowActions, signal, signIns = {} }) {
  const approved = await loadApprovedTools();
  const opened = new Map();
  const tools = [];
  const held = [];
  const failed = [];
  await Promise.all(servers.filter((server) => server.enabled && !findMcpProblem([server])).map(async (server) => {
    try {
      const connection = await openServer(server, headers[server.id] ?? '', signal, signIns[server.id]);
      opened.set(server.id, connection);
      for (const tool of await describeTools(server, connection.tools, approvedFor(approved, server))) {
        const usable = tool.kind === 'read' || (tool.kind === 'action' && allowActions);
        if (!usable) {
          continue;
        }
        (tool.status === 'approved' ? tools : held).push(tool);
      }
    } catch (error) {
      if (error.notRun) {
        return;
      }
      failed.push({ server, message: hideSentSecrets(error.message), signIn: Boolean(error.needsSignIn || error.cause?.needsSignIn) });
    }
  }));
  const close = async () => {
    await Promise.all([...opened.values()].map((connection) => connection.close()));
  };
  if (signal.aborted) {
    await close();
    throw signal.reason;
  }
  const order = (tool) => servers.indexOf(tool.server);
  const taken = new Set();
  const offered = tools.sort((a, b) => order(a) - order(b)).filter((tool) => !taken.has(tool.functionName) && taken.add(tool.functionName));

  return {
    tools: offered,
    held,
    failed,
    instructions: servers.filter((server) => opened.has(server.id) && server.instructions).map((server) => server.instructions),
    call: async (tool, args, onSend) => {
      const result = await opened.get(tool.server.id).call(tool, args, onSend);

      return { text: resultText(result), failed: Boolean(result.isError) };
    },
    close,
  };
}
