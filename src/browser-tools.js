export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * @typedef {{
 *   id: string,
 *   preset?: 'crest',
 *   name: string,
 *   label: string,
 *   command: string,
 *   args: Array<string>,
 *   readTools: Array<string>,
 *   actionTools: Array<string>,
 *   blockedTools: Array<string>,
 *   instructions: string,
 *   enabled: boolean,
 * }} BrowserTool
 */

/** @type {Readonly<BrowserTool>} */
export const CREST_PRESET = Object.freeze({
  id: 'crest',
  preset: 'crest',
  name: 'crest',
  label: 'Crest',
  command: '/Applications/Crest.app/Contents/Helpers/crest-browser',
  args: ['mcp'],
  readTools: ['identify', 'list_spaces', 'list_tabs', 'show_tab', 'take_snapshot', 'screenshot', 'scroll', 'wait_for', 'list_console_messages', 'list_network_requests', 'get_network_request'],
  actionTools: ['open_tab', 'navigate', 'click', 'hover', 'fill', 'type_text', 'press_key'],
  blockedTools: ['close_tab', 'evaluate_script'],
  instructions: [
    'You also have Crest browser tools (MCP server "crest"). Before your first Crest call, call identify with name "Margin" and color "#4f46e5".',
    'The user\'s current tab is given in <active_tab>. Find its id with list_tabs by matching the URL.',
    'Answer from <page_content> first, because it is fast. Use take_snapshot on the tab when page_content is missing, cut short, or lacks what the question needs (comments, other sections, content that loads dynamically), and screenshot when layout or visuals matter.',
    'Only click, type, navigate or open tabs when the user asks you to and those tools are available.',
  ].join('\n'),
  enabled: true,
});

/**
 * Return a fresh copy of the Crest preset.
 * @returns {BrowserTool}
 */
export function crestPreset () {
  return structuredClone({ ...CREST_PRESET });
}

/**
 * Keep only string items of a list.
 * @param {unknown} list
 * @returns {Array<string>}
 */
function strings (list) {
  return Array.isArray(list) ? list.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()) : [];
}

/**
 * Fill missing fields of a stored browser tool.
 * @param {Partial<BrowserTool>} raw
 * @returns {BrowserTool}
 */
export function normalizeTool (raw) {
  const base = raw.preset === 'crest' ? crestPreset() : {};

  return {
    ...base,
    id: String(raw.id ?? base.id ?? ''),
    name: String(raw.name ?? base.name ?? ''),
    label: String(raw.label ?? base.label ?? ''),
    command: String(raw.command ?? base.command ?? ''),
    args: raw.args ? strings(raw.args) : base.args ?? [],
    readTools: raw.readTools ? strings(raw.readTools) : base.readTools ?? [],
    actionTools: raw.actionTools ? strings(raw.actionTools) : base.actionTools ?? [],
    blockedTools: raw.blockedTools ? strings(raw.blockedTools) : base.blockedTools ?? [],
    instructions: String(raw.instructions ?? base.instructions ?? ''),
    enabled: raw.enabled !== false,
  };
}

/**
 * Load the browser tools; a fresh install lists the Crest preset switched off, since most users run no Crest.
 * @returns {Promise<Array<BrowserTool>>}
 */
export async function loadBrowserTools () {
  const { browserTools } = await chrome.storage.local.get('browserTools');

  return (browserTools ?? [{ ...crestPreset(), enabled: false }]).map(normalizeTool);
}

/**
 * Persist the browser tools.
 * @param {Array<BrowserTool>} tools
 * @returns {Promise<void>}
 */
export async function saveBrowserTools (tools) {
  await chrome.storage.local.set({ browserTools: tools });
}

/**
 * Return the first problem that would stop the host from starting a tool, or null.
 * @param {Array<BrowserTool>} tools
 * @returns {{ tool: BrowserTool, problem: 'name' | 'duplicate' | 'command' } | null}
 */
export function findToolProblem (tools) {
  const seen = new Set();
  for (const tool of tools) {
    if (!TOOL_NAME_PATTERN.test(tool.name)) {
      return { tool, problem: 'name' };
    }
    if (seen.has(tool.name)) {
      return { tool, problem: 'duplicate' };
    }
    seen.add(tool.name);
    if (!tool.command.trim()) {
      return { tool, problem: 'command' };
    }
  }

  return null;
}

/**
 * Shape the enabled tools as the native host expects them for one turn.
 * @param {Array<BrowserTool>} tools
 * @returns {Array<Omit<BrowserTool, 'id' | 'preset' | 'enabled'>>}
 */
export function hostBrowserTools (tools) {
  return tools.filter((tool) => tool.enabled).map(({ id, preset, enabled, ...rest }) => rest);
}
