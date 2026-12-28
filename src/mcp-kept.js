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
 * Close the kept connections of servers that were changed, turned off, deleted or signed out.
 * @returns {Promise<void>}
 */
async function closeOutdatedLinks () {
  const [servers, headers] = await Promise.all([loadMcpServers(), loadMcpHeaders()]);
  const keys = await Promise.all(servers.filter((server) => server.enabled).map((server) => linkKey(server, headers[server.id] ?? '')));
  keepOnlyLinks(new Set(keys));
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
 * Tell whether the server refused a call because it no longer knows the session, so the tool cannot have run.
 * @param {import('@modelcontextprotocol/client').Client} client
 * @param {Error & { data?: { status?: number } }} error
 * @returns {boolean}
 */
function lostSession (client, error) {
  return Boolean(client.transport?.sessionId) && [400, 404].includes(error.data?.status);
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
  const open = (options) => connect(server, headerLines, { ...options, timeout });
  let opened = await openLink(key, open, { signal, timeout });
  let refreshing = null;
  const refresh = async () => {
    const { link } = opened;
    opened = await openLink(key, open, { signal, timeout, current: link });
    releaseLink(link);
  };
  const run = async (tool, args) => {
    const { link, client } = opened;
    holdLink(link);
    try {
      return await client.callTool({ name: tool.name, arguments: args }, { signal });
    } finally {
      releaseLink(link);
    }
  };
  const runChecked = async (tool, args) => {
    refreshing ??= refresh().finally(() => {
      refreshing = null;
    });
    await refreshing;
    const definition = opened.tools.find((candidate) => candidate.name === tool.name);
    if (!definition || await toolHash(definition) !== tool.hash) {
      throw new Error('The server changed or removed this tool after it was listed, so Margin did not run it. Tell the user to check the tool in Settings.');
    }

    return run(tool, args);
  };

  return {
    tools: opened.tools,
    call: async (tool, args) => {
      if (tool.kind !== 'read') {
        return runChecked(tool, args);
      }
      const { client } = opened;
      try {
        return await run(tool, args);
      } catch (error) {
        if (!lostSession(client, error)) {
          throw error;
        }

        return runChecked(tool, args);
      }
    },
    close: async () => releaseLink(opened.link),
  };
}
