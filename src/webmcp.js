import { getActiveTab } from './page-context.js';

const RESULT_LIMIT = 8000;

/**
 * @typedef {{
 *   name: string,
 *   description: string,
 *   inputSchema: object,
 *   functionName: string,
 * }} PageTool
 */

/**
 * List the tools the page registered with WebMCP, read in the page's own world.
 * @returns {Promise<Array<{ name: string, description: string, inputSchema: object | string }>>}
 */
async function readPageTools () {
  if (typeof document.modelContext?.getTools !== 'function') {
    return [];
  }
  const tools = await document.modelContext.getTools();

  return tools.map((tool) => ({ name: String(tool.name), description: String(tool.description ?? ''), inputSchema: tool.inputSchema ?? null }));
}

/**
 * Run one WebMCP tool in the page's own world and return its result or the error it raised.
 * @param {string} name
 * @param {Record<string, unknown>} input
 * @returns {Promise<{ result?: unknown, error?: string }>}
 */
async function runPageTool (name, input) {
  const tool = (await document.modelContext?.getTools?.() ?? []).find((entry) => entry.name === name);
  if (!tool) {
    return { error: `The page no longer offers ${name}.` };
  }
  try {
    return { result: JSON.parse(JSON.stringify(await document.modelContext.executeTool(tool, input)) ?? 'null') };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}

/**
 * Turn a WebMCP result into text for the model, cut to a size it can read.
 * @param {unknown} result
 * @returns {string}
 */
function resultText (result) {
  const text = Array.isArray(result?.content)
    ? result.content.map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n')
    : typeof result === 'string' ? result : JSON.stringify(result);

  return text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}\n[cut at ${RESULT_LIMIT} characters]` : text;
}

/**
 * Read a tool's input schema, which the page may hand over as JSON text; undefined marks one that does not parse.
 * @param {unknown} schema
 * @returns {object | null | undefined}
 */
function parseSchema (schema) {
  if (typeof schema !== 'string') {
    return schema && typeof schema === 'object' ? schema : null;
  }
  try {
    const parsed = JSON.parse(schema);

    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read the WebMCP tools of the active tab for one turn; calls go back to that page only while it stays on the same address.
 * @returns {Promise<{ host: string, tools: Array<PageTool>, call: (tool: PageTool, args: Record<string, unknown>) => Promise<string> } | null>}
 */
export async function openPageTools () {
  const tab = await getActiveTab().catch(() => null);
  if (!tab) {
    return null;
  }
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: readPageTools }).catch(() => []);
  const taken = new Set();
  const tools = (injection?.result ?? []).flatMap((tool) => {
    const functionName = `page__${tool.name}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    const schema = parseSchema(tool.inputSchema);
    if (!tool.description || taken.has(functionName) || schema === undefined) {
      return [];
    }
    taken.add(functionName);

    return [{ name: tool.name, description: tool.description, inputSchema: schema ?? { type: 'object', properties: {} }, functionName }];
  });
  if (tools.length === 0) {
    return null;
  }

  return {
    host: new URL(tab.url).host,
    tools,
    call: async (tool, args) => {
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (current?.url !== tab.url) {
        return 'The page changed since this turn started, so Margin did not run the tool.';
      }
      const [answer] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: runPageTool, args: [tool.name, args] });
      const { result, error } = answer?.result ?? { error: 'The page did not answer.' };

      return error ? `The tool reported an error:\n${error}` : resultText(result);
    },
  };
}
