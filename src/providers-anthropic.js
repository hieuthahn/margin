import { t } from './i18n.js';
import { providerFetch, responseError } from './providers-http.js';
import { runToolLoop } from './tool-loop.js';

const ANTHROPIC_MAX_TOKENS = 32000;
const ANTHROPIC_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

/**
 * Read the output cap and accepted efforts of each model from an Anthropic models list.
 * @param {Array<object>} models
 * @returns {Record<string, import('./providers.js').ModelDetails>}
 */
export function anthropicDetails (models) {
  return Object.fromEntries(models.filter((model) => model.id).map((model) => {
    const effort = model.capabilities?.effort;
    const efforts = effort?.supported ? ANTHROPIC_EFFORTS.filter((level) => effort[level]?.supported) : [];

    return [model.id, {
      ...(Number.isFinite(model.max_tokens) ? { maxTokens: model.max_tokens } : {}),
      ...(efforts.length ? { efforts } : {}),
    }];
  }));
}

/**
 * Turn the transcript and the new content into Messages API turns, merging same-role neighbours and dropping empty text.
 * @param {Array<{ role: string, text: string }>} transcript
 * @param {string | Array<object>} content
 * @returns {Array<{ role: string, content: Array<object> }>}
 */
function toAnthropicMessages (transcript, content) {
  const blocks = (value) => (typeof value === 'string' ? [{ type: 'text', text: value }] : value)
    .filter((block) => (block.type === 'text' ? block.text.trim() : block.type === 'image'));
  const turns = [...transcript.map((message) => ({ role: message.role, content: blocks(message.text) })), { role: 'user', content: blocks(content) }];

  return turns.reduce((messages, turn) => {
    if (turn.content.length === 0) {
      return messages;
    }
    const last = messages.at(-1);
    if (last?.role === turn.role) {
      last.content.push(...turn.content);
    } else if (messages.length > 0 || turn.role === 'user') {
      messages.push({ role: turn.role, content: [...turn.content] });
    }

    return messages;
  }, []);
}

/**
 * Parse a tool_use block's streamed JSON input, falling back to an empty object.
 * @param {string} text
 * @returns {object}
 */
function parseToolInput (text) {
  try {
    const input = JSON.parse(text || '{}');

    return input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  } catch {
    return {};
  }
}

/**
 * Turn the tool loop's assistant and tool entries into Messages API turns, keeping each assistant turn's own blocks.
 * @param {Array<object>} history
 * @returns {Array<{ role: string, content: Array<object> }>}
 */
function toAnthropicHistory (history) {
  return history.reduce((messages, entry) => {
    if (entry.role === 'tool') {
      const result = { type: 'tool_result', tool_use_id: entry.tool_call_id, content: entry.images ? [{ type: 'text', text: entry.content }, ...entry.images] : entry.content };
      const last = messages.at(-1);
      if (last?.role === 'user' && last.content.every((block) => block.type === 'tool_result')) {
        last.content.push(result);
      } else {
        messages.push({ role: 'user', content: [result] });
      }
    } else if (entry.tool_calls) {
      messages.push({ role: 'assistant', content: entry.raw });
    } else {
      messages.push(entry);
    }

    return messages;
  }, []);
}

/**
 * Read a Messages API SSE stream, passing each text delta and the token usage on and keeping every content block.
 * @param {ReadableStream<Uint8Array>} body
 * @param {(text: string) => void} onText
 * @param {(usage: { input: number, output: number }) => void} onUsage
 * @param {() => void} onOutput called when any block starts, thinking and tool calls included
 * @returns {Promise<import('./tool-loop.js').ModelTurn>}
 */
async function readAnthropicStream (body, onText, onUsage, onOutput) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let input = 0;
  const blocks = [];
  const inputs = [];
  const turn = () => {
    const raw = blocks.filter(Boolean).map((block, index) => (block.type === 'tool_use' ? { ...block, input: parseToolInput(inputs[index]) } : block));

    return {
      text: raw.filter((block) => block.type === 'text').map((block) => block.text).join(''),
      toolCalls: raw.filter((block) => block.type === 'tool_use').map((block) => ({ id: block.id, name: block.name, arguments: JSON.stringify(block.input) })),
      raw,
    };
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      return turn();
    }
    buffer += value;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) {
        continue;
      }
      const event = JSON.parse(line.slice(5).trim());
      if (event.type === 'error') {
        throw new Error(event.error?.message ?? JSON.stringify(event.error));
      }
      if (event.type === 'message_start') {
        const usage = event.message?.usage ?? {};
        input = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
      } else if (event.type === 'content_block_start') {
        onOutput();
        blocks[event.index] = { ...event.content_block };
        inputs[event.index] = '';
      } else if (event.type === 'content_block_delta') {
        const block = blocks[event.index];
        if (event.delta?.type === 'text_delta') {
          onText(event.delta.text);
          if (block) {
            block.text = (block.text ?? '') + event.delta.text;
          }
        } else if (block && event.delta?.type === 'input_json_delta') {
          inputs[event.index] += event.delta.partial_json ?? '';
        } else if (block && event.delta?.type === 'thinking_delta') {
          block.thinking = (block.thinking ?? '') + event.delta.thinking;
        } else if (block && event.delta?.type === 'signature_delta') {
          block.signature = event.delta.signature;
        }
      } else if (event.type === 'message_delta') {
        if (event.delta?.stop_reason === 'refusal') {
          throw new Error(t('error.refused'));
        }
        onUsage({ input, output: event.usage?.output_tokens ?? 0 });
      } else if (event.type === 'message_stop') {
        await reader.cancel().catch(() => {});

        return turn();
      }
    }
  }
}

/**
 * Describe tools for the Messages API; a turn that already holds tool blocks must keep the tools and may only forbid them.
 * @param {Array<object>} tools - OpenAI-shaped function tools
 * @param {boolean} forbid
 * @returns {object}
 */
function toolOptions (tools, forbid) {
  if (tools.length === 0) {
    return {};
  }

  return {
    tools: tools.map(({ function: fn }) => ({ name: fn.name, description: fn.description, input_schema: fn.parameters })),
    ...(forbid ? { tool_choice: { type: 'none' } } : {}),
  };
}

/**
 * Stream one chat reply from the Anthropic Messages API; with tools and a callTool handler, run the tool loop.
 * @param {{
 *   provider: { baseUrl: string, apiKey?: string },
 *   model: string,
 *   effort?: string,
 *   maxTokens?: number,
 *   system: string,
 *   content: string | Array<object>,
 *   transcript: Array<{ role: string, text: string }>,
 *   signal: AbortSignal,
 *   onText: (text: string) => void,
 *   onOutput: () => void,
 *   onUsage: (usage: { input: number, output: number }) => void,
 *   tools?: Array<object>,
 *   callTool?: (call: import('./tool-loop.js').ToolCall) => Promise<string>,
 *   isParallel?: (call: import('./tool-loop.js').ToolCall) => boolean,
 *   onToolLimit?: () => void,
 *   beforeRequest?: () => Promise<void>,
 * }} params
 * @returns {Promise<void>}
 */
export async function streamAnthropic ({ provider, model, effort, maxTokens, system, content, transcript, signal, onText, onOutput, onUsage, tools = [], callTool, isParallel, onToolLimit = () => {}, beforeRequest = async () => {} }) {
  let wroteText = false;
  const requestTurn = async (history, turnTools) => {
    await beforeRequest();
    const response = await providerFetch(provider.baseUrl, 'messages', {
      method: 'POST',
      apiKey: provider.apiKey,
      kind: 'anthropic',
      signal,
      body: JSON.stringify({
        model,
        max_tokens: Math.min(ANTHROPIC_MAX_TOKENS, maxTokens ?? ANTHROPIC_MAX_TOKENS),
        stream: true,
        ...(effort ? { output_config: { effort } } : {}),
        ...(system ? { system } : {}),
        ...toolOptions(turnTools.length ? turnTools : tools, turnTools.length === 0 && history.some((entry) => entry.tool_calls)),
        messages: toAnthropicHistory(history),
      }),
    });
    if (!response.ok) {
      throw await responseError(response, provider.baseUrl);
    }
    let separate = wroteText;

    return readAnthropicStream(response.body, (text) => {
      onText(separate ? `\n\n${text}` : text);
      separate = false;
      wroteText = true;
    }, onUsage, onOutput);
  };
  const messages = toAnthropicMessages(transcript, content);

  if (!tools.length || !callTool) {
    await requestTurn(messages, []);

    return;
  }
  await runToolLoop({ messages, tools, requestTurn, callTool, isParallel, onLimit: onToolLimit, signal });
}
