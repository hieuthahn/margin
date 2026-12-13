import { t } from '../i18n.js';
import { declaresPermission } from '../platform.js';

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
  { preset: 'poe', label: 'Poe', baseUrl: 'https://api.poe.com/v1', keyUrl: 'https://poe.com/api/keys', hintKey: 'plan.poe' },
  { preset: 'venice', label: 'Venice', baseUrl: 'https://api.venice.ai/api/v1', keyUrl: 'https://venice.ai/settings/api', hintKey: 'plan.venice' },
  { preset: 'openrouter', hintKey: 'plan.openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys' },
  { preset: 'together', label: 'Together AI', baseUrl: 'https://api.together.ai/v1', keyUrl: 'https://api.together.ai/settings/api-keys' },
  { preset: 'gemini', hintKey: 'plan.google', label: 'Gemini (OpenAI-compatible, beta)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey' },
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

/**
 * Tell which wire format a stored provider speaks, from the preset it was made from.
 * @param {{ preset?: string }} provider
 * @returns {'openai-compat' | 'anthropic'}
 */
export function providerKind (provider) {
  return PROVIDER_PRESETS.find((preset) => preset.preset === provider.preset)?.kind ?? 'openai-compat';
}
