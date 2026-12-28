import { attributeValue, fenced } from './data-fence.js';

export const MAX_TOOL_ROUNDS = 8;
const MAX_PARALLEL_CALLS = 6;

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
 * Give each call its own event channel, and pass events on as if the calls ran one after another in the order they opened.
 * @param {(event: object) => void} onEvent
 * @returns {() => { emit: (event: object) => void, close: () => void }}
 */
export function orderEventsByCall (onEvent) {
  const channels = [];

  return () => {
    const channel = { waiting: [], closed: false };
    channels.push(channel);

    return {
      emit: (event) => {
        if (channel === channels[0]) {
          onEvent(event);
        } else {
          channel.waiting.push(event);
        }
      },
      close: () => {
        channel.closed = true;
        while (channels[0]?.closed) {
          channels.shift();
          channels[0]?.waiting.splice(0).forEach(onEvent);
        }
      },
    };
  };
}

/**
 * Split calls into batches that keep their order: neighbouring parallel calls share one, any other call is alone.
 * @param {Array<ToolCall>} calls
 * @param {(call: ToolCall) => boolean} isParallel
 * @returns {Array<Array<ToolCall>>}
 */
function toBatches (calls, isParallel) {
  const batches = [];
  let open = false;
  for (const call of calls) {
    const parallel = isParallel(call);
    if (parallel && open) {
      batches.at(-1).push(call);
    } else {
      batches.push([call]);
    }
    open = parallel;
  }

  return batches;
}

/**
 * Run a batch of calls at the same time, up to the limit, and settle every started call before failing.
 * @param {Array<ToolCall>} calls
 * @param {(call: ToolCall) => Promise<string | { text: string, images?: Array<object> }>} callTool
 * @param {AbortSignal} signal
 * @returns {Promise<Array<string | { text: string, images?: Array<object> }>>}
 */
async function runBatch (calls, callTool, signal) {
  const results = [];
  let next = 0;
  const work = async () => {
    while (next < calls.length) {
      signal.throwIfAborted();
      const index = next;
      next += 1;
      try {
        results[index] = await callTool(calls[index]);
      } catch (error) {
        next = calls.length;
        throw error;
      }
    }
  };
  const workers = await Promise.allSettled(Array.from({ length: Math.min(MAX_PARALLEL_CALLS, calls.length) }, work));
  const failure = workers.find((worker) => worker.status === 'rejected');
  if (failure) {
    throw failure.reason;
  }

  return results;
}

/**
 * Run model turns until one answers without a tool call; past the round limit, ask once more with no tools.
 * @param {{
 *   messages: Array<object>,
 *   tools: Array<object>,
 *   requestTurn: (messages: Array<object>, tools: Array<object>) => Promise<ModelTurn>,
 *   callTool: (call: ToolCall) => Promise<string | { text: string, images?: Array<object> }>,
 *   isParallel?: (call: ToolCall) => boolean,
 *   onLimit?: () => void,
 *   maxRounds?: number,
 *   signal: AbortSignal,
 * }} params
 * @returns {Promise<{ rounds: number }>}
 */
export async function runToolLoop ({ messages, tools, requestTurn, callTool, isParallel = () => false, onLimit = () => {}, maxRounds = MAX_TOOL_ROUNDS, signal }) {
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
    for (const batch of toBatches(turn.toolCalls, isParallel)) {
      const results = await runBatch(batch, callTool, signal);
      for (const [index, call] of batch.entries()) {
        const result = results[index];
        const { text, images = [] } = typeof result === 'string' ? { text: result } : result;
        history.push({ role: 'tool', tool_call_id: call.id, content: wrapToolResult(call.name, text), ...(images.length ? { images } : {}) });
      }
    }
  }
  onLimit();
  await requestTurn(history, []);

  return { rounds: maxRounds };
}
