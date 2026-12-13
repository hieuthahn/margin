import { pickFastGeminiModel } from '../gemini-probe.js';
import { PROVIDER_PRESETS } from './catalog.js';

const KEY_PREFIXES = [
  ['AIza', 'gemini'],
  ['AQ.', 'gemini'],
  ['sk-ant-', 'anthropic'],
  ['sk-proj-', 'openai'],
  ['sk-or-v1-', 'openrouter'],
  ['gsk_', 'groq'],
  ['xai-', 'xai'],
];

export function detectPreset (value) {
  const assignment = /^(?:export\s+)?([A-Z0-9]+)_API_KEY\s*=/.exec(value.trim());
  if (assignment) {
    const name = assignment[1].toLowerCase();
    const preset = name === 'google' ? 'gemini' : name;
    return PROVIDER_PRESETS.find((item) => item.keyUrl && item.preset === preset)?.preset;
  }

  return KEY_PREFIXES.find(([prefix]) => value.trim().startsWith(prefix))?.[1];
}

const PREFERRED = {
  openai: [/^gpt-[\d.]+-mini$/, /^gpt-4o-mini$/, /^gpt-[\d.]+$/, /^gpt-4o$/],
  anthropic: [/^claude-.*haiku/, /^claude-.*sonnet/, /^claude-.*opus/],
  deepseek: [/^deepseek-chat$/, /^deepseek-.*flash/, /^deepseek-/],
  groq: [/^llama-.*instant/, /^llama-/, /^openai\/gpt-oss/],
  poe: [/^gemini-[\d.]+-flash-lite$/, /^gpt-[\d.]+-mini$/, /^assistant$/],
  venice: [/^gemini-[\d-]+-flash-lite$/, /^qwen-.*flash$/, /^llama-3\.3-70b$/],
  openrouter: [/^openai\/gpt-[\d.]+-mini$/, /^openai\/gpt-4o-mini$/],
  xai: [/^grok-.*fast/, /^grok-/],
  mistral: [/^mistral-small-latest$/, /^mistral-.*latest$/],
  kimi: [/^kimi-k[0-9.]+$/, /^moonshot-v1-128k$/, /^moonshot-v1-32k$/, /^kimi-/],
  qwen: [/^qwen-flash$/, /^qwen-plus$/, /^qwen-turbo$/],
  together: [/llama.*instruct/i, /qwen.*instruct/i],
};

const NON_CHAT = /embed|image|tts|audio|realtime|transcri|moderation|whisper|rerank|guard|video|speech|codex|instruct-legacy/i;

export async function suggestModel ({ preset, baseUrl, apiKey, models }) {
  if (preset === 'gemini') {
    return pickFastGeminiModel({ baseUrl, apiKey, models });
  }
  const candidates = models.filter((id) => !NON_CHAT.test(id)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const pattern of PREFERRED[preset] ?? []) {
    const model = candidates.find((id) => pattern.test(id));
    if (model) return { model };
  }

  return { model: candidates.length === 1 && preset !== 'custom' && preset !== 'openrouter' ? candidates[0] : '' };
}
