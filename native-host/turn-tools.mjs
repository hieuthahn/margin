import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CREST_MCP_BIN = process.env.MARGIN_CREST_BIN ?? '/Applications/Crest.app/Contents/Helpers/crest-browser';

export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

export const LEGACY_CREST = {
  name: 'crest',
  label: 'Crest',
  command: CREST_MCP_BIN,
  args: ['mcp'],
  readTools: ['identify', 'list_spaces', 'list_tabs', 'show_tab', 'take_snapshot', 'screenshot', 'scroll', 'wait_for', 'list_console_messages', 'list_network_requests', 'get_network_request'],
  actionTools: ['open_tab', 'navigate', 'click', 'hover', 'fill', 'type_text', 'press_key'],
  blockedTools: ['close_tab', 'evaluate_script'],
  instructions: '',
};

/**
 * Keep the string items of a list.
 * @param {unknown} list
 * @returns {Array<string>}
 */
export function stringList (list) {
  return Array.isArray(list) ? list.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()) : [];
}

/**
 * Pick the browser tools a turn may start, skipping invalid ones and absolute commands missing on this machine.
 * @param {object} request
 * @returns {{ tools: Array<object>, missing: Array<string> }}
 */
export function resolveBrowserTools (request) {
  const requested = Array.isArray(request.browserTools) ? request.browserTools : request.useCrest === false ? [] : [LEGACY_CREST];
  const seen = new Set();
  const missing = [];
  const tools = requested.flatMap((raw) => {
    const name = String(raw?.name ?? '');
    const command = String(raw?.command ?? '').trim();
    if (!TOOL_NAME_PATTERN.test(name) || seen.has(name) || !command) {
      return [];
    }
    seen.add(name);
    const label = String(raw.label || name).slice(0, 40);
    if (command.startsWith('/') && !existsSync(command)) {
      missing.push(label);

      return [];
    }
    const readTools = stringList(raw.readTools);
    const actionTools = stringList(raw.actionTools);
    const blockedTools = stringList(raw.blockedTools);
    const allowed = [...readTools, ...(request.allowActions ? actionTools : [])];
    if (allowed.length === 0) {
      return [];
    }

    return [{
      name,
      label,
      command,
      args: stringList(raw.args),
      instructions: String(raw.instructions ?? '').trim(),
      allowed,
      actions: request.allowActions ? actionTools : [],
      blocked: [...(request.allowActions ? [] : actionTools), ...blockedTools],
    }];
  });

  return { tools, missing };
}

/**
 * Append the instructions of the tools that will actually start to the system prompt.
 * @param {string} system
 * @param {Array<{ instructions: string }>} tools
 * @returns {string}
 */
export function withToolInstructions (system, tools) {
  const notes = tools.map((tool) => tool.instructions).filter(Boolean);

  return notes.length ? `${system}\n\n${notes.join('\n\n')}` : system;
}

/**
 * Name the browser tool behind an MCP tool call for the activity line.
 * @param {Array<{ name: string, label: string }>} tools
 * @param {string} server
 * @param {string} tool
 * @returns {string}
 */
export function toolActivity (tools, server, tool) {
  const owner = tools.find((item) => item.name === server) ?? (tools.length === 1 ? tools[0] : null);

  return `${owner?.label ?? 'MCP'} · ${tool}`;
}

/**
 * List config overrides that switch off the user's own Codex MCP servers for this session.
 * @param {Array<string>} ownNames
 * @param {string} [codexHome]
 * @returns {Array<string>}
 */
export function userCodexServerOverrides (ownNames, codexHome = process.env.CODEX_HOME ?? join(homedir(), '.codex')) {
  try {
    const config = readFileSync(join(codexHome, 'config.toml'), 'utf8');
    const names = new Set([...config.matchAll(/^\[mcp_servers\.([\w-]+)\]/gm)].map((match) => match[1]));
    for (const name of ownNames) {
      names.delete(name);
    }

    return [...names].flatMap((name) => ['-c', `mcp_servers.${name}.enabled=false`]);
  } catch {
    return [];
  }
}
