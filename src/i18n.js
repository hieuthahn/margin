import { VI_ONBOARDING } from './messages/vi-onboarding.js';
import { EN_ONBOARDING } from './messages/en-onboarding.js';
import { VI_PANEL } from './messages/vi-panel.js';
import { VI_SETTINGS } from './messages/vi-settings.js';
import { EN_PANEL } from './messages/en-panel.js';
import { EN_SETTINGS } from './messages/en-settings.js';
import { EN_PRESETS } from './messages/en-presets.js';
import { VI_PRESETS } from './messages/vi-presets.js';
import { EN_HISTORY } from './messages/en-history.js';
import { VI_HISTORY } from './messages/vi-history.js';
import { EN_NOTICES } from './messages/en-notices.js';
import { VI_NOTICES } from './messages/vi-notices.js';
import { EN_ERRORS } from './messages/en-errors.js';
import { VI_ERRORS } from './messages/vi-errors.js';
import { EN_TIPS } from './messages/en-tips.js';
import { VI_TIPS } from './messages/vi-tips.js';

const MESSAGES = Object.freeze({
  vi: { ...VI_PANEL, ...VI_ONBOARDING, ...VI_ERRORS, ...VI_TIPS, ...VI_NOTICES, ...VI_HISTORY, ...VI_SETTINGS, ...VI_PRESETS },
  en: { ...EN_PANEL, ...EN_ONBOARDING, ...EN_ERRORS, ...EN_TIPS, ...EN_NOTICES, ...EN_HISTORY, ...EN_SETTINGS, ...EN_PRESETS },
});

export const UI_LANGUAGES = Object.freeze([
  { value: 'en', label: 'English', answer: 'English' },
  { value: 'vi', label: 'Tiếng Việt', answer: 'Tiếng Việt' },
]);

let locale = 'en';

const REGION_LANGUAGES = Object.freeze({
  'Asia/Ho_Chi_Minh': 'vi',
  'Asia/Saigon': 'vi',
  'Asia/Tokyo': 'ja',
  'Asia/Seoul': 'ko',
  'Asia/Bangkok': 'th',
  'Asia/Shanghai': 'zh-cn',
  'Asia/Taipei': 'zh-tw',
  'Asia/Hong_Kong': 'zh-hk',
  'Asia/Jakarta': 'id',
  'Europe/Berlin': 'de',
  'Europe/Paris': 'fr',
  'Europe/Madrid': 'es',
  'Europe/Lisbon': 'pt',
  'America/Sao_Paulo': 'pt',
});

/**
 * List the languages to try in order: the one of the region the system clock is set to, then the browser's.
 * @returns {Array<string>}
 */
export function preferredLanguages () {
  let zone = '';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    // noop
  }

  return [REGION_LANGUAGES[zone], globalThis.navigator?.language].filter(Boolean).map((tag) => tag.toLowerCase());
}

/**
 * Pick the interface locale from a stored choice, falling back to the region and then the browser language.
 * @param {string | undefined} choice
 * @returns {'vi' | 'en'}
 */
export function resolveLocale (choice) {
  if (choice && choice !== 'auto' && MESSAGES[choice]) {
    return choice;
  }
  const match = preferredLanguages().find((tag) => /^(vi|en)/.test(tag));

  return match?.startsWith('vi') ? 'vi' : 'en';
}

/**
 * Load the interface language from storage; call once before rendering.
 * @returns {Promise<string>}
 */
export async function initI18n () {
  const { uiLanguage } = await chrome.storage.local.get('uiLanguage');
  locale = resolveLocale(uiLanguage);
  document.documentElement.lang = locale;

  return locale;
}

/**
 * get: the active interface locale.
 * @returns {string}
 */
export function currentLocale () {
  return locale;
}

/**
 * Translate a message key, filling {name} placeholders.
 * @param {string} key
 * @param {Record<string, string | number>} [params]
 * @returns {string}
 */
export function t (key, params = {}) {
  const template = MESSAGES[locale][key] ?? MESSAGES.en[key] ?? key;

  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

/**
 * Translate every element marked with data-i18n attributes under a root.
 * @param {ParentNode} root
 */
export function applyI18n (root = document) {
  for (const element of root.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }
  for (const [attribute, dataKey] of [['title', 'i18nTitle'], ['aria-label', 'i18nAria'], ['placeholder', 'i18nPlaceholder']]) {
    for (const element of root.querySelectorAll(`[data-${dataKey.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}]`)) {
      element.setAttribute(attribute, t(element.dataset[dataKey]));
    }
  }
}
