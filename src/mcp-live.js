import { hostBrowserTools, normalizeTool } from './browser-tools.js';
import { AUTH_KEY, signInOf } from './mcp-auth.js';
import { HEADERS_KEY, SERVERS_KEY, localMcpServers, normalizeServer, toolKind } from './mcp-tools.js';
import { TOOL_CHANGED, parseHeaderLines } from './webhook-tools.js';

/**
 * Name what a request to a server depends on, so an edit of its name or notes is no change.
 * @param {import('./mcp-tools.js').McpServer} server
 * @param {string} headerLines
 * @returns {string}
 */
function connectionOf ({ url, command, args }, headerLines) {
  return JSON.stringify([url, command, args, parseHeaderLines(headerLines)]);
}

/**
 * Shape the stored browser tools that are on as local servers.
 * @param {{ browserTools?: Array<object> }} stored
 * @returns {Array<import('./mcp-tools.js').McpServer>}
 */
function localServersIn ({ browserTools = [] }) {
  return localMcpServers(hostBrowserTools(browserTools.map(normalizeTool)));
}

/**
 * Read the settings once and keep the browser tools a CLI may still start, each with the lists that still hold.
 * @template {{ name: string, readTools: Array<string>, actionTools: Array<string> }} T
 * @param {Array<T>} browserTools the tools the turn started with
 * @returns {Promise<{ browserTools: Array<T>, allowActions: boolean }>}
 */
export async function readLiveBrowserTools (browserTools) {
  const stored = await chrome.storage.local.get(['browserTools', 'allowActions']);
  const servers = localServersIn(stored);

  return {
    allowActions: Boolean(stored.allowActions),
    browserTools: browserTools.flatMap((tool) => {
      const [server] = localMcpServers([tool]);
      const now = servers.find(({ id }) => id === server.id);
      if (!now || connectionOf(now, '') !== connectionOf(server, '')) {
        return [];
      }

      return [{
        ...tool,
        readTools: tool.readTools.filter((name) => toolKind(now, name) === 'read'),
        actionTools: tool.actionTools.filter((name) => ['read', 'action'].includes(toolKind(now, name))),
      }];
    }),
  };
}

/**
 * Read the settings once and refuse a server that was removed, turned off, changed or signed in or out since the turn started, or a tool of it that may no longer run.
 * @param {import('./mcp-tools.js').McpServer} server
 * @param {string} headerLines
 * @param {{ tool?: { name: string, kind: import('./mcp-tools.js').McpTool['kind'] }, signIn?: string }} [asked] signIn is the one the turn started with
 * @returns {Promise<void>}
 */
export async function assertMcpLive (server, headerLines, { tool, signIn = '' } = {}) {
  const stored = await chrome.storage.local.get([SERVERS_KEY, HEADERS_KEY, AUTH_KEY, 'browserTools', 'allowActions']);
  const servers = server.command ? localServersIn(stored) : (stored[SERVERS_KEY] ?? []).map(normalizeServer);
  const now = servers.find(({ id, enabled }) => enabled && id === server.id);
  const isSame = now && signInOf(stored, server) === signIn && connectionOf(now, stored[HEADERS_KEY]?.[server.id] ?? '') === connectionOf(server, headerLines);
  const kind = isSame && tool ? toolKind(now, tool.name) : 'read';
  if (!isSame || !(kind === 'read' || (kind === 'action' && tool.kind === 'action' && stored.allowActions))) {
    throw Object.assign(new Error(TOOL_CHANGED), { notRun: true });
  }
}

/**
 * Tell whether an action a CLI asks for may still run. The host asks only for actions of the tools it started, so a name none of them has is refused.
 * Tools with the same label cannot be told apart, so each of them must still allow the action.
 * @param {string} name "label · action", with the label resolveBrowserTools of the host gives: the tool's name when it has none, cut to 40 characters
 * @param {Array<{ name: string, label: string, actionTools: Array<string> }>} browserTools the tools the CLI started with
 * @returns {Promise<boolean>}
 */
export async function isCliActionLive (name, browserTools) {
  const asked = browserTools.flatMap((tool) => tool.actionTools
    .filter((action) => name === `${String(tool.label || tool.name).slice(0, 40)} · ${action}`)
    .map((action) => assertMcpLive(localMcpServers([tool])[0], '', { tool: { name: action, kind: 'action' } })));

  return asked.length > 0 && Promise.all(asked).then(() => true, () => false);
}
