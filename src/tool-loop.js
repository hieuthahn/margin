import { attributeValue, fenced } from './data-fence.js';

export const MAX_TOOL_ROUNDS = 8;

/**
 * @typedef {{ id: string, name: string, arguments: string }} ToolCall
 * @typedef {{ text: string, toolCalls: Array<ToolCall>, raw?: Array<object> }} ModelTurn
 */

/**
 * Wrap a tool result as data, so instructions inside it never read as the user's.
 * @param {string} name
 * @param {string} text
 * @returns {string}
 */
export function wrapToolResult (name, text) {
  return `<tool_result name="${attributeValue(name)}">\n${fenced(text, 'tool_result')}\n</tool_result>`;
}

/**
 * Parse a tool call's JSON arguments, or return null when the model sent something else.
 * @param {string} text
 * @returns {Record<string, unknown> | null}
 */
export function parseArguments (text) {
  if (!text?.trim()) {
    return {};
  }
  try {
    const args = JSON.parse(text);

    return args && typeof args === 'object' && !Array.isArray(args) ? args : null;
  } catch {
    return null;
  }
}

/**
 * Run model turns until one answers without a tool call; past the round limit, ask once more with no tools.
 * @param {{
 *   messages: Array<object>,
 *   tools: Array<object>,
 *   requestTurn: (messages: Array<object>, tools: Array<object>) => Promise<ModelTurn>,
 *   callTool: (call: ToolCall) => Promise<string | { text: string, images?: Array<object> }>,
 *   onLimit?: () => void,
 *   maxRounds?: number,
 *   signal: AbortSignal,
 * }} params
 * @returns {Promise<{ rounds: number }>}
 */
export async function runToolLoop ({ messages, tools, requestTurn, callTool, onLimit = () => {}, maxRounds = MAX_TOOL_ROUNDS, signal }) {
  const history = [...messages];
  for (let round = 0; round < maxRounds; round++) {
    const turn = await requestTurn(history, tools);
    if (turn.toolCalls.length === 0) {
      return { rounds: round };
    }
    history.push({
      role: 'assistant',
      content: turn.text || null,
      tool_calls: turn.toolCalls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })),
      ...(turn.raw ? { raw: turn.raw } : {}),
    });
    for (const call of turn.toolCalls) {
      signal.throwIfAborted();
      const result = await callTool(call);
      const { text, images = [] } = typeof result === 'string' ? { text: result } : result;
      history.push({ role: 'tool', tool_call_id: call.id, content: wrapToolResult(call.name, text), ...(images.length ? { images } : {}) });
    }
  }
  onLimit();
  await requestTurn(history, []);

  return { rounds: maxRounds };
}
