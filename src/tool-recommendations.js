import { CREST_PRESET } from './browser-tools.js';

/**
 * A need lists what helps with it: tools to add, or features Margin already has.
 * @typedef {{ id: string, items: Array<{ tool: string } | { feature: 'mention' | 'attach' | 'select' }> }} ToolNeed
 */

/** @type {ReadonlyArray<ToolNeed>} */
export const TOOL_NEEDS = Object.freeze([
  { id: 'compare', items: [{ feature: 'mention' }, { feature: 'select' }] },
  { id: 'files', items: [{ feature: 'attach' }] },
  { id: 'act', items: [{ tool: 'crest' }, { tool: 'playwright' }] },
  { id: 'debug', items: [{ tool: 'chrome-devtools' }] },
  { id: 'docs', items: [{ tool: 'context7' }] },
]);

/** @type {Readonly<Record<string, import('./browser-tools.js').BrowserTool>>} */
export const RECOMMENDED_TOOLS = Object.freeze({
  crest: CREST_PRESET,
  'chrome-devtools': {
    id: 'chrome-devtools',
    name: 'chrome-devtools',
    label: 'Chrome DevTools',
    command: 'npx',
    args: ['-y', 'chrome-devtools-mcp@1.11.0'],
    readTools: ['list_pages', 'select_page', 'take_snapshot', 'take_screenshot', 'list_console_messages', 'get_console_message', 'list_network_requests', 'get_network_request', 'get_css_styles', 'wait_for', 'performance_start_trace', 'performance_stop_trace', 'performance_analyze_insight', 'lighthouse_audit'],
    actionTools: ['navigate_page', 'new_page', 'close_page', 'click', 'hover', 'drag', 'fill', 'fill_form', 'type_text', 'press_key', 'handle_dialog', 'upload_file', 'emulate', 'resize_page'],
    blockedTools: ['evaluate_script'],
    instructions: 'You also have Chrome DevTools tools (MCP server "chrome-devtools"). They drive a separate Chrome window, so open the URL from <active_tab> with navigate_page before you inspect it. Use them for console errors, network requests, performance traces and Lighthouse audits.',
    enabled: true,
  },
  playwright: {
    id: 'playwright',
    name: 'playwright',
    label: 'Playwright',
    command: 'npx',
    args: ['-y', '@playwright/mcp@0.0.83'],
    readTools: ['browser_snapshot', 'browser_take_screenshot', 'browser_console_messages', 'browser_network_requests', 'browser_network_request', 'browser_find', 'browser_wait_for'],
    actionTools: ['browser_navigate', 'browser_navigate_back', 'browser_click', 'browser_hover', 'browser_drag', 'browser_drop', 'browser_type', 'browser_press_key', 'browser_fill_form', 'browser_select_option', 'browser_file_upload', 'browser_handle_dialog', 'browser_resize', 'browser_emulate_media', 'browser_tabs', 'browser_close'],
    blockedTools: ['browser_evaluate', 'browser_run_code_unsafe'],
    instructions: 'You also have Playwright tools (MCP server "playwright"). They drive a separate browser, so open the URL from <active_tab> with browser_navigate first. Use them to walk through a user flow step by step and report what happens at each step.',
    enabled: true,
  },
  context7: {
    id: 'context7',
    name: 'context7',
    label: 'Context7',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp@4.4.2'],
    readTools: [],
    actionTools: [],
    blockedTools: [],
    instructions: 'You also have Context7 tools (MCP server "context7"). When the page or question involves a library, framework or API, fetch its current documentation with them instead of relying on memory.',
    enabled: true,
  },
});

/**
 * Copy a recommended tool into a record the user owns, keeping the Crest preset marker.
 * @param {string} id
 * @returns {import('./browser-tools.js').BrowserTool}
 */
export function recommendedTool (id) {
  return structuredClone({ ...RECOMMENDED_TOOLS[id] });
}
