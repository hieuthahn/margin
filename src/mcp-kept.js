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
 * Open an HTTP server for one turn over the connection kept from earlier turns, with its tools listed now.
 * Each call lists them again first, so a tool that changed meanwhile never runs and an expired session is replaced before the call.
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
  let checking = null;
  const check = async () => {
    const { link } = opened;
    opened = await openLink(key, open, { signal, timeout, current: link });
    releaseLink(link);

    return opened;
  };

  return {
    tools: opened.tools,
    call: async (tool, args) => {
      checking ??= check().finally(() => {
        checking = null;
      });
      const { link, client, tools } = await checking;
      holdLink(link);
      try {
        const definition = tools.find((candidate) => candidate.name === tool.name);
        if (!definition || await toolHash(definition) !== tool.hash) {
          throw new Error('The server changed or removed this tool after it was listed, so Margin did not run it. Tell the user to check the tool in Settings.');
        }

        return await client.callTool({ name: tool.name, arguments: args }, { signal });
      } finally {
        releaseLink(link);
      }
    },
    close: async () => releaseLink(opened.link),
  };
}
