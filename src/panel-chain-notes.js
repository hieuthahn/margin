import { isBuiltinProvider } from './builtin-ai.js';
import { t } from './i18n.js';
import { isMissingHost } from './llm.js';
import { thread } from './panel-dom.js';
import { appendMessage } from './panel-messages.js';
import { providerLabel } from './settings.js';

/**
 * Shorten a provider failure reason for display.
 * @param {string} reason
 * @param {string} [generic] what to show when the reason matches no known cause
 * @returns {string}
 */
export function shortReason (reason, generic = t('reason.failed')) {
  if (/usage limit|rate limit|quota|429|exceeded|too many/i.test(reason)) {
    return t('reason.quota');
  }
  if (/HTTP (502|503|529)\b/.test(reason)) {
    return t('reason.busy');
  }
  if (isMissingHost(reason)) {
    return t('reason.noHost');
  }
  if (/HTTP 40[13]|invalid api key|incorrect api key/i.test(reason)) {
    return t('reason.badKey');
  }
  if (/log ?in|auth|unauthori/i.test(reason)) {
    return t('reason.login');
  }
  if (reason === t('error.nativeAccess')) {
    return t('reason.noAccess');
  }

  return generic;
}

/**
 * Name a step the way the waiting pill does.
 * @param {object} settings
 * @param {{ provider: string, model: string }} step
 * @returns {string}
 */
export function stepLabel (settings, { provider, model }) {
  const label = providerLabel(settings, provider);

  return isBuiltinProvider(provider) ? label : `${label} · ${model}`;
}

/**
 * Tell whether the thread already says a provider is passed over, with no newer failure since.
 * @param {string} provider
 * @returns {boolean}
 */
export function isSkipShown (provider) {
  const notes = [...thread.querySelectorAll('.is-fallback')];

  return notes.slice(notes.findLastIndex((note) => !note.dataset.skipped) + 1).some((note) => note.dataset.skipped === provider);
}

/**
 * Add a note saying why another provider answers.
 * @param {'chat.fallback' | 'chat.skipped' | 'chat.left' | 'chat.leftSkipped' | 'chat.stayed'} key
 * @param {object} settings
 * @param {{ from: string, to?: string, reason: string }} event
 * @returns {HTMLElement}
 */
export function chainNote (key, settings, { from, to, reason }) {
  const note = appendMessage('meta', t(key, { from: providerLabel(settings, from), reason: shortReason(reason), to: providerLabel(settings, to) }));
  note.title = reason;
  note.classList.add('is-fallback');

  return note;
}
