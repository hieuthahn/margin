import { t } from './i18n.js';

export const BUILTIN_ID = 'builtin';
export const BUILTIN_MODEL = 'on-device';
const LANGUAGE_CODES = Object.freeze({ English: 'en', Español: 'es', 日本語: 'ja', Deutsch: 'de', Français: 'fr' });
const KEEP_TAIL_CHARS = 2000;
const AVAILABILITY_TIMEOUT_MS = 3000;

/**
 * Tell whether a provider id is the browser's built-in model.
 * @param {string} providerId
 * @returns {boolean}
 */
export function isBuiltinProvider (providerId) {
  return providerId === BUILTIN_ID;
}

/**
 * Tell whether the built-in model writes the given answer language well.
 * @param {string} language
 * @returns {boolean}
 */
export function builtinSpeaks (language) {
  return Object.hasOwn(LANGUAGE_CODES, language);
}

/**
 * Describe what the browser's built-in model would need for the answer language.
 * @param {string} language
 * @returns {{ expectedInputs: Array<object>, expectedOutputs: Array<object> }}
 */
function sessionOptions (language) {
  const code = LANGUAGE_CODES[language] ?? 'en';

  return { expectedInputs: [{ type: 'text', languages: [code] }], expectedOutputs: [{ type: 'text', languages: [code] }] };
}

/**
 * Ask the browser whether its built-in model can run here.
 * @param {string} language
 * @returns {Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>}
 */
export async function builtinAvailability (language) {
  if (!('LanguageModel' in globalThis)) {
    return 'unavailable';
  }
  // Some Chromium builds never settle this promise, which would leave onboarding blank forever.
  const giveUp = new Promise((resolve) => setTimeout(() => resolve('unavailable'), AVAILABILITY_TIMEOUT_MS));
  try {
    return await Promise.race([globalThis.LanguageModel.availability(sessionOptions(language)), giveUp]);
  } catch {
    return 'unavailable';
  }
}

/**
 * Download the built-in model if needed, reporting progress from 0 to 1.
 * @param {string} language
 * @param {(loaded: number) => void} onProgress
 * @returns {Promise<void>}
 */
export async function prepareBuiltin (language, onProgress) {
  const session = await globalThis.LanguageModel.create({
    ...sessionOptions(language),
    monitor (monitor) {
      monitor.addEventListener('downloadprogress', (event) => onProgress(event.total ? event.loaded / event.total : event.loaded));
    },
  });
  session.destroy();
}

/**
 * Flatten message content to text, since the built-in model here reads text only.
 * @param {string | Array<object>} content
 * @returns {string}
 */
function contentText (content) {
  return typeof content === 'string' ? content : content.filter((block) => block.type === 'text').map((block) => block.text).join('\n\n');
}

/**
 * Cut the middle of a long prompt so it fits the model, keeping the start of the page and the request at the end.
 * @param {string} text
 * @param {number} ratio share of the text that fits
 * @returns {string}
 */
function fitText (text, ratio) {
  const marker = `\n\n[…${t('chat.builtinCut')}…]\n\n`;
  const budget = Math.max(0, Math.floor(text.length * ratio * 0.9) - marker.length);
  const tail = Math.min(KEEP_TAIL_CHARS, Math.floor(budget / 2));

  return `${text.slice(0, budget - tail)}${marker}${text.slice(text.length - tail)}`;
}

/**
 * Stream a reply from the browser's built-in model, trimming page text that does not fit its context.
 * @param {{ provider: string, model: string }} step
 * @param {{ system: string, content: string | Array<object>, transcript: Array<{ role: string, text: string }>, language: string, signal: AbortSignal, onText: (text: string) => void, onEvent: (event: object) => void }} request
 * @returns {Promise<{ provider: string, model: string, sessionId: null }>}
 */
export async function streamBuiltin (step, { system, content, transcript, language, signal, onText, onEvent }) {
  if (!('LanguageModel' in globalThis)) {
    throw new Error(t('error.builtinMissing'));
  }
  const session = await globalThis.LanguageModel.create({
    ...sessionOptions(language),
    signal,
    initialPrompts: [
      { role: 'system', content: builtinSpeaks(language) ? system : `${system}\n\nAnswer in English.` },
      ...transcript.map((turn) => ({ role: turn.role === 'user' ? 'user' : 'assistant', content: turn.text })),
    ],
  });
  try {
    let text = contentText(content);
    const room = (session.inputQuota ?? Infinity) - (session.inputUsage ?? 0);
    const needed = await session.measureInputUsage?.(text) ?? 0;
    if (needed > room) {
      text = fitText(text, room / needed);
      onEvent({ type: 'activity', label: t('chat.builtinTrimmed') });
    }
    for await (const chunk of session.promptStreaming(text, { signal })) {
      onText(chunk);
    }
  } finally {
    session.destroy();
  }

  return { provider: step.provider, model: BUILTIN_MODEL, sessionId: null };
}
