import { hostBrowserTools, normalizeTool } from './browser-tools.js';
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
 * Read the settings once and refuse a server that was removed, turned off or changed since the turn started, or a tool of it that may no longer run.
 * @param {import('./mcp-tools.js').McpServer} server
 * @param {string} headerLines
 * @param {{ name: string, kind: import('./mcp-tools.js').McpTool['kind'] }} [tool]
 * @returns {Promise<void>}
 */
export async function assertMcpLive (server, headerLines, tool) {
  const stored = await chrome.storage.local.get([SERVERS_KEY, HEADERS_KEY, 'browserTools', 'allowActions']);
  const servers = server.command
    ? localMcpServers(hostBrowserTools((stored.browserTools ?? []).map(normalizeTool)))
    : (stored[SERVERS_KEY] ?? []).map(normalizeServer);
  const now = servers.find(({ id, enabled }) => enabled && id === server.id);
  const isSame = now && connectionOf(now, stored[HEADERS_KEY]?.[server.id] ?? '') === connectionOf(server, headerLines);
  const kind = isSame && tool ? toolKind(now, tool.name) : 'read';
  if (!isSame || !(kind === 'read' || (kind === 'action' && tool.kind === 'action' && stored.allowActions))) {
    throw Object.assign(new Error(TOOL_CHANGED), { notRun: true });
  }
}

/**
 * Tell whether an action a CLI asks for, named "label · action" by the host, may still run.
 * @param {string} name
 * @param {Array<{ name: string, label: string, actionTools: Array<string> }>} browserTools the tools the CLI started with
 * @returns {Promise<boolean>}
 */
export async function isCliActionLive (name, browserTools) {
  const actionOf = (tool) => tool.actionTools.find((action) => name === `${tool.label} · ${action}`);
  const owner = browserTools.find(actionOf);
  try {
    if (!owner) {
      return Boolean((await chrome.storage.local.get('allowActions')).allowActions);
    }
    await assertMcpLive(localMcpServers([owner])[0], '', { name: actionOf(owner), kind: 'action' });

    return true;
  } catch {
    return false;
  }
}
