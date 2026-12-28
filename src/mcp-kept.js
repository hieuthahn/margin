import { AUTH_KEY, mcpSignInId } from './mcp-auth.js';
import { holdLink, keepOnlyLinks, openLink, releaseLink } from './mcp-links.js';
import { HEADERS_KEY, SERVERS_KEY, connect, loadMcpHeaders, loadMcpServers, toolHash } from './mcp-tools.js';

/**
 * @typedef {import('./mcp-tools.js').McpServer} McpServer
 * @typedef {import('./mcp-tools.js').McpTool} McpTool
 */

/**
 * Identify a connection by everything that must open a new one when it changes; it holds secrets, so it stays in memory.
 * @param {McpServer} server
 * @param {string} headerLines
 * @returns {Promise<string>}
 */
async function linkKey (server, headerLines) {
  return JSON.stringify([server, headerLines, await mcpSignInId(server)]);
}

/**
 * Close the kept connections of servers that were changed, turned off, deleted or signed out, or all of them when the settings cannot be read.
 * @returns {Promise<void>}
 */
async function closeOutdatedLinks () {
  try {
    const [servers, headers] = await Promise.all([loadMcpServers(), loadMcpHeaders()]);
    const keys = await Promise.all(servers.filter((server) => server.enabled).map((server) => linkKey(server, headers[server.id] ?? '')));
    keepOnlyLinks(new Set(keys));
  } catch {
    keepOnlyLinks(new Set());
  }
}

/**
 * Close outdated connections as soon as a setting changes; adding the same listener again does nothing.
 * @param {Record<string, chrome.storage.StorageChange>} changes
 * @param {string} area
 */
function onSettingsChanged (changes, area) {
  if (area === 'local' && [SERVERS_KEY, HEADERS_KEY, AUTH_KEY].some((key) => key in changes)) {
    closeOutdatedLinks();
  }
}

/**
 * Cut a request's HTTP exchange when the client cancels it; the SDK only notifies a 2025 server, and a kept connection stays open.
 * @param {import('@modelcontextprotocol/client').Client} client
 * @returns {import('@modelcontextprotocol/client').Client}
 */
function cutCancelledRequests (client) {
  const { transport } = client;
  const running = new Map();
  const send = transport.send.bind(transport);
  const receive = transport.onmessage;
  transport.onmessage = (message, extra) => {
    if (message.method === undefined) {
      running.delete(message.id);
    }
    receive(message, extra);
  };
  transport.send = (message, options = {}) => {
    if (message.method === 'notifications/cancelled') {
      running.get(message.params.requestId)?.abort();
      running.delete(message.params.requestId);
    }
    if (message.id === undefined || message.method === undefined || options.requestSignal) {
      return send(message, options);
    }
    const controller = new AbortController();
    running.set(message.id, controller);

    return send(message, { ...options, requestSignal: controller.signal }).catch((error) => {
      running.delete(message.id);
      throw error;
    });
  };

  return client;
}

/**
 * Tell whether the server refused a call with the HTTP status of an unknown session: 404 by the specification, 400 on many servers.
 * @param {import('@modelcontextprotocol/client').Client} client
 * @param {Error} error
 * @returns {Promise<boolean>}
 */
async function maySignalLostSession (client, error) {
  const { SdkHttpError } = await import('@modelcontextprotocol/client');

  return Boolean(client.transport?.sessionId) && error instanceof SdkHttpError && [400, 404].includes(error.data.status);
}

/**
 * Open an HTTP server for one turn over the connection kept from earlier turns, with its tools listed now.
 * An action lists them again right before it runs, since its approval may take minutes; a read runs on the turn's list.
 * @param {McpServer} server
 * @param {string} headerLines
 * @param {{ signal: AbortSignal, timeout: number }} options
 * @returns {Promise<{
 *   tools: Array<object>,
 *   call: (tool: McpTool, args: Record<string, unknown>) => Promise<object>,
 *   close: () => Promise<void>,
 * }>}
 */
export async function openKeptServer (server, headerLines, { signal, timeout }) {
  chrome.storage.onChanged.addListener(onSettingsChanged);
  const key = await linkKey(server, headerLines);
  const open = async (attempt) => cutCancelledRequests(await connect(server, headerLines, attempt));
  const options = { signal, timeout, onKept: closeOutdatedLinks };
  let opened = await openLink(key, open, options);
  let refreshing = null;
  const refresh = async () => {
    const { link } = opened;
    opened = await openLink(key, open, { ...options, current: link });
    releaseLink(link);
  };
  const refreshOnce = () => {
    refreshing ??= refresh().finally(() => {
      refreshing = null;
    });

    return refreshing;
  };
  const run = async ({ link }, tool, args) => {
    holdLink(link);
    try {
      return await link.client.callTool({ name: tool.name, arguments: args }, { signal });
    } finally {
      releaseLink(link);
    }
  };
  const runListed = async (tool, args) => {
    const definition = opened.tools.find((candidate) => candidate.name === tool.name);
    if (!definition || await toolHash(definition) !== tool.hash) {
      throw new Error('The server changed or removed this tool after it was listed, so Margin did not run it. Tell the user to check the tool in Settings.');
    }

    return run(opened, tool, args);
  };

  return {
    tools: opened.tools,
    call: async (tool, args) => {
      if (tool.kind !== 'read') {
        await refreshOnce();

        return runListed(tool, args);
      }
      const used = opened;
      try {
        return await run(used, tool, args);
      } catch (error) {
        if (!await maySignalLostSession(used.link.client, error)) {
          throw error;
        }
        await refreshOnce();
        // The old session still answered the list, so the refusal was about this call.
        if (opened.link === used.link) {
          throw error;
        }

        return runListed(tool, args);
      }
    },
    close: async () => releaseLink(opened.link),
  };
}
