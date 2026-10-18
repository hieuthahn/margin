import { t } from './i18n.js';
import { runToolLoop } from './tool-loop.js';

export const NATIVE_PROVIDERS = Object.freeze({
  chatgpt: { id: 'chatgpt', kind: 'native-cli', label: 'ChatGPT' },
  claude: { id: 'claude', kind: 'native-cli', label: 'Claude' },
});

export const PROVIDER_PRESETS = Object.freeze([
  { preset: 'xai', label: 'Grok (xAI)', baseUrl: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai' },
  { preset: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', keyUrl: 'https://platform.deepseek.com/api_keys' },
  { preset: 'kimi', label: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.ai/v1', keyUrl: 'https://platform.kimi.ai' },
  { preset: 'qwen', label: 'Qwen (Alibaba Model Studio)', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://modelstudio.console.alibabacloud.com', hintKey: 'preset.qwenHint' },
  { preset: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys' },
  { preset: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys' },
  { preset: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys' },
  { preset: 'together', label: 'Together AI', baseUrl: 'https://api.together.ai/v1', keyUrl: 'https://api.together.ai/settings/api-keys' },
  { preset: 'gemini', label: 'Gemini (OpenAI-compatible, beta)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey' },
  { preset: 'anthropic', label: 'Anthropic API (Claude)', baseUrl: 'https://api.anthropic.com/v1', keyUrl: 'https://console.anthropic.com/settings/keys', kind: 'anthropic' },
  { preset: 'openai', label: 'OpenAI API', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys' },
  { preset: 'ollama', labelKey: 'preset.ollama', baseUrl: 'http://localhost:11434/v1', local: true, hintKey: 'preset.ollamaHint' },
  { preset: 'lmstudio', labelKey: 'preset.lmstudio', baseUrl: 'http://localhost:1234/v1', local: true, hintKey: 'preset.lmstudioHint' },
  { preset: 'custom', labelKey: 'preset.custom', baseUrl: '' },
]);

/**
 * Return the translated label and setup hint of a provider preset.
 * @param {{ label?: string, labelKey?: string, hintKey?: string }} preset
 * @returns {{ label: string, hint: string }}
 */
export function describePreset (preset) {
  return {
    label: preset.labelKey ? t(preset.labelKey) : preset.label,
    hint: preset.hintKey ? t(preset.hintKey, { WorkspaceId: '{WorkspaceId}' }) : '',
  };
}

/**
 * Tell whether a provider id belongs to a CLI provider run by the native host.
 * @param {string} providerId
 * @returns {boolean}
 */
export function isNativeProvider (providerId) {
  return Object.hasOwn(NATIVE_PROVIDERS, providerId);
}

const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_MAX_TOKENS = 32000;
const ANTHROPIC_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
const DEFAULT_API_EFFORT = 'medium';

/**
 * @typedef {{ maxTokens?: number, efforts?: Array<string> }} ModelDetails
 */

/**
 * Tell which wire format a stored provider speaks, from the preset it was made from.
 * @param {{ preset?: string }} provider
 * @returns {'openai-compat' | 'anthropic'}
 */
export function providerKind (provider) {
  return PROVIDER_PRESETS.find((preset) => preset.preset === provider.preset)?.kind ?? 'openai-compat';
}

/**
 * Join a base URL and an endpoint path without doubling slashes.
 * @param {string} baseUrl
 * @param {string} path
 * @returns {string}
 */
function endpoint (baseUrl, path) {
  return `${baseUrl.replace(/\/+$/, '')}/${path}`;
}

/**
 * Build request headers for a provider of the given kind.
 * Anthropic rejects calls with a browser Origin unless the direct-browser-access header opts in.
 * @param {string} apiKey
 * @param {'openai-compat' | 'anthropic'} [kind]
 * @returns {Record<string, string>}
 */
function buildHeaders (apiKey, kind = 'openai-compat') {
  if (kind === 'anthropic') {
    return {
      'Content-Type': 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(apiKey ? { 'x-api-key': apiKey } : {}),
    };
  }

  return {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

/**
 * Tell whether a base URL points at a server on this machine.
 * @param {string} baseUrl
 * @returns {boolean}
 */
function isLocalUrl (baseUrl) {
  return /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(baseUrl);
}

/**
 * Turn a failed HTTP response into an error carrying the provider's own message; a local 403 is the origin check of Ollama and its kin.
 * @param {Response} response
 * @param {string} baseUrl
 * @returns {Promise<Error & { status: number }>}
 */
async function responseError (response, baseUrl) {
  if (response.status === 403 && isLocalUrl(baseUrl)) {
    return Object.assign(new Error(t('error.localForbidden', { url: baseUrl })), { status: 403 });
  }
  const body = await response.text().catch(() => '');
  let detail = body.slice(0, 300);
  try {
    const parsed = JSON.parse(body);
    detail = parsed.error?.message ?? parsed.message ?? parsed.detail ?? detail;
  } catch {
    // noop
  }
  const error = new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  error.status = response.status;

  return error;
}

/**
 * Explain a network failure, which for local servers is usually CORS or a stopped server.
 * @param {Error} error
 * @param {string} baseUrl
 * @returns {Error & { network?: boolean }}
 */
function networkError (error, baseUrl) {
  if (error.name === 'AbortError' || error.status) {
    return error;
  }
  const local = isLocalUrl(baseUrl);

  return Object.assign(new Error(local
    ? t('error.connectLocal', { url: baseUrl })
    : t('error.connect', { url: baseUrl, error: error.message })), { network: true });
}

/**
 * Return the efforts an API provider's model accepts, empty when the provider reported none.
 * @param {{ defaultModel?: string, modelDetails?: Record<string, ModelDetails> } | undefined} provider
 * @param {string} model
 * @returns {Array<string>}
 */
export function modelEfforts (provider, model) {
  return provider?.modelDetails?.[model || provider.defaultModel]?.efforts ?? [];
}

/**
 * Pick the effort an API request sends: the task's effort when the model accepts it, else medium, else the lowest.
 * @param {Array<string>} efforts
 * @param {string | undefined} wanted
 * @returns {string | undefined}
 */
export function resolveEffort (efforts, wanted) {
  if (efforts.includes(wanted)) {
    return wanted;
  }

  return efforts.includes(DEFAULT_API_EFFORT) ? DEFAULT_API_EFFORT : efforts[0];
}

/**
 * Read the output cap and accepted efforts of each model from an Anthropic models list.
 * @param {Array<object>} models
 * @returns {Record<string, ModelDetails>}
 */
function anthropicDetails (models) {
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
 * List the model ids a provider serves.
 * @param {{ baseUrl: string, apiKey?: string, kind?: 'openai-compat' | 'anthropic', signal?: AbortSignal }} params
 * @returns {Promise<Array<string>>}
 */
export async function listModels (params) {
  return (await fetchModels(params)).ids;
}

/**
 * List the model ids a provider serves, with the output cap and efforts of each model when the provider reports them.
 * @param {{ baseUrl: string, apiKey?: string, kind?: 'openai-compat' | 'anthropic', signal?: AbortSignal }} params
 * @returns {Promise<{ ids: Array<string>, details: Record<string, ModelDetails> }>}
 */
export async function fetchModels ({ baseUrl, apiKey = '', kind = 'openai-compat', signal }) {
  let response;
  try {
    response = await fetch(endpoint(baseUrl, kind === 'anthropic' ? 'models?limit=1000' : 'models'), { headers: buildHeaders(apiKey, kind), signal });
  } catch (error) {
    throw networkError(error, baseUrl);
  }
  if (!response.ok) {
    throw await responseError(response, baseUrl);
  }
  const payload = await response.json();
  const models = payload.data ?? payload.models ?? [];

  return {
    ids: models.map((model) => model.id ?? model.name).filter(Boolean).sort(),
    details: kind === 'anthropic' ? anthropicDetails(models) : {},
  };
}

/**
 * Convert Anthropic-shaped content blocks into OpenAI chat content.
 * @param {string | Array<object>} content
 * @param {boolean} withImages
 * @returns {string | Array<object>}
 */
function toChatContent (content, withImages) {
  if (typeof content === 'string') {
    return content;
  }
  const parts = content.flatMap((block) => {
    if (block.type === 'text') {
      return [{ type: 'text', text: block.text }];
    }
    if (block.type === 'image' && withImages) {
      return [{ type: 'image_url', image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` } }];
    }

    return [];
  });

  return parts.every((part) => part.type === 'text') ? parts.map((part) => part.text).join('\n\n') : parts;
}

/**
 * Tell whether content carries an image block.
 * @param {string | Array<object>} content
 * @returns {boolean}
 */
function hasImages (content) {
  return Array.isArray(content) && content.some((block) => block.type === 'image');
}

/**
 * Drop a leading <think> block that some local reasoning models stream as plain text.
 * @param {(text: string) => void} onText
 * @returns {(text: string) => void}
 */
function stripThinking (onText) {
  let buffer = '';
  let state = 'start';

  return (text) => {
    if (state === 'pass') {
      onText(text);

      return;
    }
    buffer += text;
    if (state === 'start') {
      const trimmed = buffer.trimStart();
      if (trimmed.length < '<think>'.length && '<think>'.startsWith(trimmed)) {
        return;
      }
      if (!trimmed.startsWith('<think>')) {
        state = 'pass';
        onText(buffer);

        return;
      }
      state = 'thinking';
    }
    const close = buffer.indexOf('</think>');
    if (close !== -1) {
      state = 'pass';
      const rest = buffer.slice(close + '</think>'.length).trimStart();
      if (rest) {
        onText(rest);
      }
    }
  };
}

/**
 * Read an OpenAI-compatible SSE stream, passing each content delta and the token usage on and gathering tool calls.
 * @param {ReadableStream<Uint8Array>} body
 * @param {(text: string) => void} onText
 * @param {(usage: { input: number, output: number }) => void} onUsage
 * @returns {Promise<import('./tool-loop.js').ModelTurn>}
 */
async function readChatStream (body, onText, onUsage) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let text = '';
  const calls = [];
  const turn = () => ({ text, toolCalls: calls.filter((call) => call.name).map((call, index) => ({ ...call, id: call.id || `call_${index}` })) });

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
      const data = line.slice(5).trim();
      if (data === '[DONE]') {
        await reader.cancel().catch(() => {});

        return turn();
      }
      const chunk = JSON.parse(data);
      if (chunk.error) {
        throw new Error(chunk.error.message ?? JSON.stringify(chunk.error));
      }
      if (chunk.usage?.prompt_tokens !== undefined || chunk.usage?.completion_tokens !== undefined) {
        onUsage({ input: chunk.usage.prompt_tokens ?? 0, output: chunk.usage.completion_tokens ?? 0 });
      }
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) {
        text += delta.content;
        onText(delta.content);
      }
      for (const part of delta?.tool_calls ?? []) {
        const call = calls[part.index ?? calls.length] ??= { id: '', name: '', arguments: '' };
        call.id ||= part.id ?? '';
        call.name += part.function?.name ?? '';
        call.arguments += part.function?.arguments ?? '';
      }
    }
  }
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
      const result = { type: 'tool_result', tool_use_id: entry.tool_call_id, content: entry.content };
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
 * @returns {Promise<import('./tool-loop.js').ModelTurn>}
 */
async function readAnthropicStream (body, onText, onUsage) {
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
 *   onUsage: (usage: { input: number, output: number }) => void,
 *   tools?: Array<object>,
 *   callTool?: (call: import('./tool-loop.js').ToolCall) => Promise<string>,
 *   onToolLimit?: () => void,
 * }} params
 * @returns {Promise<void>}
 */
async function streamAnthropic ({ provider, model, effort, maxTokens, system, content, transcript, signal, onText, onUsage, tools = [], callTool, onToolLimit = () => {} }) {
  let wroteText = false;
  const requestTurn = async (history, turnTools) => {
    let response;
    try {
      response = await fetch(endpoint(provider.baseUrl, 'messages'), {
        method: 'POST',
        headers: buildHeaders(provider.apiKey, 'anthropic'),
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
    } catch (error) {
      throw networkError(error, provider.baseUrl);
    }
    if (!response.ok) {
      throw await responseError(response, provider.baseUrl);
    }
    let separate = wroteText;

    return readAnthropicStream(response.body, (text) => {
      onText(separate ? `\n\n${text}` : text);
      separate = false;
      wroteText = true;
    }, onUsage);
  };
  const messages = toAnthropicMessages(transcript, content);

  if (!tools.length || !callTool) {
    await requestTurn(messages, []);

    return;
  }
  await runToolLoop({ messages, tools, requestTurn, callTool, onLimit: onToolLimit, signal });
}

/**
 * Stream a chat reply; with tools and a callTool handler, keep calling tools until the model answers.
 * @param {{
 *   provider: { baseUrl: string, apiKey: string, kind?: string },
 *   model: string,
 *   effort?: string,
 *   maxTokens?: number,
 *   system: string,
 *   content: string | Array<object>,
 *   transcript: Array<{ role: string, text: string }>,
 *   signal: AbortSignal,
 *   onText: (text: string) => void,
 *   onNotice?: (label: string) => void,
 *   onUsage?: (usage: { input: number, output: number }) => void,
 *   tools?: Array<object>,
 *   callTool?: (call: import('./tool-loop.js').ToolCall) => Promise<string>,
 *   onToolLimit?: () => void,
 * }} params
 * @returns {Promise<void>}
 */
export async function streamChat ({ provider, model, effort, maxTokens, system, content, transcript, signal, onText, onNotice = () => {}, onUsage = () => {}, tools = [], callTool, onToolLimit = () => {} }) {
  if (provider.kind === 'anthropic') {
    return streamAnthropic({ provider, model, effort, maxTokens, system, content, transcript, signal, onText, onUsage, tools, callTool, onToolLimit });
  }
  let withImages = true;
  let wroteText = false;
  const emit = stripThinking((text) => {
    wroteText = true;
    onText(text);
  });
  const userTurn = () => ({ role: 'user', content: toChatContent(content, withImages) });
  const messages = [{ role: 'system', content: system }, ...transcript.map((message) => ({ role: message.role, content: message.text })), userTurn()];
  const userIndex = messages.length - 1;
  const send = (turnMessages, turnTools) => fetch(endpoint(provider.baseUrl, 'chat/completions'), {
    method: 'POST',
    headers: buildHeaders(provider.apiKey),
    signal,
    body: JSON.stringify({ model, stream: true, messages: turnMessages, ...(turnTools.length ? { tools: turnTools } : {}) }),
  });
  const requestTurn = async (turnMessages, turnTools) => {
    let response;
    try {
      response = await send(turnMessages, turnTools);
      if (!response.ok && withImages && hasImages(content) && response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 403 && response.status !== 429) {
        onNotice(t('notice.noImage'));
        withImages = false;
        turnMessages[userIndex] = userTurn();
        response = await send(turnMessages, turnTools);
      }
    } catch (error) {
      throw networkError(error, provider.baseUrl);
    }
    if (!response.ok) {
      throw await responseError(response, provider.baseUrl);
    }
    let separate = wroteText;

    return readChatStream(response.body, (text) => {
      emit(separate ? `\n\n${text}` : text);
      separate = false;
    }, onUsage);
  };

  if (!tools.length || !callTool) {
    await requestTurn(messages, []);

    return;
  }
  await runToolLoop({ messages, tools, requestTurn, callTool, onLimit: onToolLimit, signal });
}
