import { t } from './i18n.js';
import { anthropicDetails, streamAnthropic } from './providers-anthropic.js';
import { buildHeaders, endpoint, networkError, responseError } from './providers-http.js';
import { runToolLoop } from './tool-loop.js';
import { declaresPermission } from './platform.js';

const CLI_PROVIDERS = Object.freeze({
  chatgpt: { id: 'chatgpt', kind: 'native-cli', label: 'ChatGPT' },
  claude: { id: 'claude', kind: 'native-cli', label: 'Claude' },
});

export const NATIVE_PROVIDERS = declaresPermission('nativeMessaging') ? CLI_PROVIDERS : Object.freeze({});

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

const GEMINI_SKIPPED = /embed|image|tts|audio|live|vision|aqa|learnlm|gemma|transcribe|translate|customtools/i;

/**
 * Read the version of a Gemini model id, such as 3.5 from models/gemini-3.5-flash.
 * @param {string} model
 * @returns {number}
 */
function geminiVersion (model) {
  return Number(/gemini-(\d+(?:\.\d+)?)/.exec(model)?.[1] ?? 0);
}

/**
 * Pick the everyday chat model from a Gemini list: the newest stable Flash, since Google retires older ones for new keys.
 * @param {Array<string>} models
 * @returns {string}
 */
export function pickGeminiModel (models) {
  const chat = models.filter((model) => !GEMINI_SKIPPED.test(model)).sort((a, b) => geminiVersion(b) - geminiVersion(a));
  const flash = chat.filter((model) => /flash/i.test(model));

  return flash.find((model) => !/lite|preview|exp/i.test(model)) ?? flash[0] ?? chat[0] ?? models[0] ?? '';
}

/**
 * List the stable Gemini Flash and Flash-Lite chat models, newest first.
 * @param {Array<string>} models
 * @returns {Array<string>}
 */
export function stableGeminiFlash (models) {
  return models.filter((model) => /flash/i.test(model) && !GEMINI_SKIPPED.test(model) && !/preview|exp/i.test(model)).sort((a, b) => geminiVersion(b) - geminiVersion(a));
}

/**
 * Pick a Gemini model likely to answer sooner than the current one: the newest stable Flash-Lite, else an older stable Flash.
 * @param {Array<string>} models
 * @param {string} current
 * @returns {string} empty when no other model qualifies
 */
export function fasterGeminiModel (models, current) {
  const stable = stableGeminiFlash(models);
  const lite = stable.filter((model) => /lite/i.test(model));
  const older = stable.filter((model) => !/lite/i.test(model) && geminiVersion(model) < geminiVersion(current));

  return [...lite, ...older].find((model) => model !== current) ?? '';
}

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
 * Send tool messages as text and move the images they returned into one user turn after them, since chat tool messages carry text only.
 * @param {Array<object>} messages
 * @param {boolean} withImages
 * @returns {Array<object>}
 */
function toChatHistory (messages, withImages) {
  const turns = [];
  let pending = [];
  const flush = () => {
    if (pending.length) {
      turns.push({ role: 'user', content: toChatContent([{ type: 'text', text: 'The images the tool calls above returned.' }, ...pending], withImages) });
      pending = [];
    }
  };
  for (const { images, ...message } of messages) {
    if (message.role !== 'tool') {
      flush();
    }
    turns.push(message);
    pending.push(...images ?? []);
  }
  flush();

  return turns;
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
    body: JSON.stringify({ model, stream: true, messages: toChatHistory(turnMessages, withImages), ...(turnTools.length ? { tools: turnTools } : {}) }),
  });
  const requestTurn = async (turnMessages, turnTools) => {
    let response;
    try {
      response = await send(turnMessages, turnTools);
      if (!response.ok && withImages && (hasImages(content) || turnMessages.some((message) => message.images?.length)) && response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 403 && response.status !== 429) {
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
