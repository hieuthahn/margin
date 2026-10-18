import { BUILTIN_ID, builtinAvailability, builtinSpeaks, isBuiltinProvider, prepareBuiltin } from './builtin-ai.js';
import { t } from './i18n.js';
import { hostInstalled } from './llm.js';
import { isNativeProvider, listModels, PROVIDER_PRESETS } from './providers.js';
import { hasNative, requestNative, requestOrigin } from './permissions.js';
import { loadProviderKeys, loadSettings, saveModelOverride, saveProviderKeys, saveSettings } from './settings.js';

const GEMINI_KEY_URL = 'https://aistudio.google.com/apikey';
const GEMINI_KEY = /^AIza[\w-]{30,}$/;
const SUCCESS_MS = 450;
const EXTERNAL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';
const LOCK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const CHEVRON_ICON = '<svg class="onboard-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
const SKIPPED_MODELS = /embed|image|tts|audio|live|vision|aqa|learnlm|gemma/i;

/**
 * Tell whether no provider can answer yet: nothing on-device, no API provider, and no native host for the CLIs.
 * @returns {Promise<boolean>}
 */
export async function needsOnboarding () {
  const settings = await loadSettings();
  const enabled = settings.providerChain.filter((step) => step.enabled);
  if (enabled.some((step) => settings.providers.some((provider) => provider.id === step.id))) {
    return false;
  }
  if (enabled.some((step) => isBuiltinProvider(step.id)) && await builtinAvailability(settings.language) !== 'unavailable') {
    return false;
  }

  return !(enabled.some((step) => isNativeProvider(step.id)) && await hostInstalled());
}

/**
 * Put a provider first in the chain and switch off the CLIs when their host is missing, so the first reply never waits on a failing step.
 * @param {string} providerId
 * @param {{ providers?: Array<object> }} [extra]
 * @returns {Promise<void>}
 */
async function useFirst (providerId, extra = {}) {
  const settings = await loadSettings();
  const host = await hostInstalled();
  const rest = settings.providerChain
    .filter((step) => step.id !== providerId)
    .map((step) => (isNativeProvider(step.id) && !host ? { ...step, enabled: false } : step));
  await saveSettings({ ...extra, providerChain: [{ id: providerId, enabled: true }, ...rest] });
  await saveModelOverride(null);
}

/**
 * Pick the everyday chat model from a Gemini model list, preferring a Flash model.
 * @param {Array<string>} models
 * @returns {string}
 */
function pickGeminiModel (models) {
  const chat = models.filter((model) => !SKIPPED_MODELS.test(model));

  return chat.find((model) => /flash/i.test(model) && !/lite|preview|exp/i.test(model)) ?? chat.find((model) => /flash/i.test(model)) ?? chat[0] ?? models[0] ?? '';
}

/**
 * Create an element with a class and optional text.
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function element (tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;

  return node;
}

/**
 * Strip what people paste around a key: spaces, quotes and a shell assignment such as export GEMINI_API_KEY=.
 * @param {string} value
 * @returns {string}
 */
export function cleanKey (value) {
  return value.trim().replace(/^(?:export\s+)?[A-Z_][A-Z0-9_]*\s*=\s*/, '').replace(/^(['"])(.*)\1$/, '$2').trim();
}

/**
 * Build one numbered step whose number lines up with the first control in it.
 * @param {number} number
 * @param {Array<Node>} content
 * @returns {HTMLLIElement}
 */
function step (number, content) {
  const row = element('li', 'onboard-step');
  const badge = element('span', 'onboard-step-n', String(number));
  badge.setAttribute('aria-hidden', 'true');
  const body = element('div', 'onboard-step-body');
  body.append(...content);
  row.append(badge, body);

  return row;
}

/**
 * Mount the first-run screen that gets a user with nothing installed to a working AI.
 * @param {{ root: HTMLElement, onChange: (shown: boolean) => void, onReady: () => void }} params
 * @returns {{ refresh: () => Promise<boolean> }}
 */
export function mountOnboarding ({ root, onChange, onReady }) {
  let busy = false;

  const builtinCard = (speaks, language) => {
    const card = element('div', 'onboard-door');
    card.append(
      element('strong', 'onboard-door-title', t('onboard.builtin.title')),
      element('p', 'onboard-door-body', t('onboard.builtin.body')),
      ...(speaks ? [] : [element('p', 'onboard-warn', t('onboard.builtin.language', { language }))]),
    );
    const button = element('button', 'onboard-primary', t('onboard.builtin.start'));
    button.type = 'button';
    const progress = element('progress', 'onboard-progress');
    progress.max = 1;
    progress.hidden = true;
    const status = element('p', 'onboard-status');
    button.addEventListener('click', async () => {
      busy = true;
      button.disabled = true;
      progress.hidden = false;
      status.textContent = t('onboard.builtin.downloading');
      try {
        await prepareBuiltin(language, (loaded) => {
          progress.value = loaded;
          status.textContent = t('onboard.builtin.progress', { percent: Math.round(loaded * 100) });
        });
        await useFirst(BUILTIN_ID);
        busy = false;
        onReady();
      } catch (error) {
        busy = false;
        button.disabled = false;
        progress.hidden = true;
        status.textContent = t('onboard.builtin.failed', { error: error.message });
      }
    });
    card.append(button, progress, status);

    return card;
  };

  const geminiCard = () => {
    const preset = PROVIDER_PRESETS.find((item) => item.preset === 'gemini');
    const card = element('div', 'onboard-door');
    card.append(
      element('strong', 'onboard-door-title', t('onboard.gemini.title')),
      element('p', 'onboard-door-body', t('onboard.gemini.body')),
    );
    const open = element('a', 'onboard-secondary onboard-link');
    open.append(element('span', 'onboard-link-text', t('onboard.gemini.open')));
    open.insertAdjacentHTML('beforeend', EXTERNAL_ICON);
    open.href = GEMINI_KEY_URL;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    const input = element('input', 'onboard-key');
    input.type = 'password';
    input.placeholder = t('onboard.gemini.paste');
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', t('onboard.gemini.paste'));
    const connect = element('button', 'onboard-primary', t('onboard.gemini.connect'));
    connect.type = 'button';
    const field = element('div', 'onboard-field');
    field.append(input, connect);
    const status = element('p', 'onboard-status');
    status.setAttribute('role', 'status');
    const steps = element('ol', 'onboard-steps');
    steps.append(step(1, [open]), step(2, [field, status]));
    const privacy = element('p', 'onboard-note', t('onboard.gemini.privacy'));
    privacy.insertAdjacentHTML('afterbegin', LOCK_ICON);

    const showError = (text) => {
      status.textContent = text;
      status.classList.add('is-error');
      input.setAttribute('aria-invalid', 'true');
      field.classList.remove('is-shaking');
      void field.offsetWidth;
      field.classList.add('is-shaking');
      input.focus();
    };
    const run = async () => {
      if (busy) {
        return;
      }
      const apiKey = cleanKey(input.value);
      input.value = apiKey;
      if (!apiKey) {
        showError(t('onboard.gemini.needKey'));

        return;
      }
      const access = requestOrigin(preset.baseUrl).catch(() => false);
      busy = true;
      connect.disabled = true;
      input.readOnly = true;
      field.classList.add('is-busy');
      status.classList.remove('is-error');
      status.textContent = t('onboard.gemini.checking');
      try {
        await access;
        const { devGeminiBase } = await chrome.storage.local.get('devGeminiBase');
        const baseUrl = devGeminiBase ?? preset.baseUrl;
        const models = (await listModels({ baseUrl, apiKey })).map((model) => model.replace(/^models\//, ''));
        const id = `gemini-${Date.now().toString(36)}`;
        const settings = await loadSettings();
        const provider = { id, preset: 'gemini', label: 'Gemini', baseUrl, defaultModel: pickGeminiModel(models), models };
        await saveProviderKeys({ ...(await loadProviderKeys()), [id]: apiKey });
        field.classList.replace('is-busy', 'is-done');
        connect.textContent = t('onboard.gemini.connected');
        status.textContent = '';
        await new Promise((resolve) => setTimeout(resolve, SUCCESS_MS));
        await useFirst(id, { providers: [...settings.providers, provider] });
        busy = false;
        onReady();
      } catch (error) {
        busy = false;
        connect.disabled = false;
        input.readOnly = false;
        field.classList.remove('is-busy');
        showError(t('onboard.gemini.failed', { error: error.message }));
      }
    };
    connect.addEventListener('click', run);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        run();
      }
    });
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      status.classList.remove('is-error');
      status.textContent = '';
    });
    input.addEventListener('paste', () => {
      setTimeout(() => {
        input.value = cleanKey(input.value);
        if (GEMINI_KEY.test(input.value)) {
          run();
        }
      }, 0);
    });
    open.addEventListener('click', () => {
      addEventListener('focus', () => input.focus(), { once: true });
    });
    card.append(steps, privacy);

    return card;
  };

  const cliCard = () => {
    const card = element('details', 'onboard-door onboard-advanced');
    const summary = element('summary', 'onboard-door-title', t('onboard.cli.title'));
    summary.insertAdjacentHTML('afterbegin', CHEVRON_ICON);
    const body = element('div', 'onboard-advanced-body');
    body.append(element('p', 'onboard-door-body', t('onboard.cli.body')));
    card.append(summary, body);
    hasNative().then((granted) => {
      if (granted) {
        return;
      }
      const button = element('button', 'onboard-secondary', t('permission.allowNative'));
      button.type = 'button';
      button.addEventListener('click', async () => {
        if (await requestNative().catch(() => false)) {
          onReady();
        }
      });
      body.append(button);
    });

    return card;
  };

  return {
    async refresh () {
      if (busy) {
        return true;
      }
      const shown = await needsOnboarding();
      if (shown && !root.hidden && root.childElementCount) {
        return true;
      }
      root.hidden = !shown;
      onChange(shown);
      if (!shown) {
        root.replaceChildren();

        return false;
      }
      const { language } = await loadSettings();
      const availability = await builtinAvailability(language);
      const speaks = builtinSpeaks(language);
      const doors = [geminiCard()];
      if (availability !== 'unavailable') {
        doors[speaks ? 'unshift' : 'push'](builtinCard(speaks, language));
      }
      const parts = [element('p', 'onboard-title', t('onboard.title')), element('p', 'onboard-body', t('onboard.body')), ...doors, cliCard()];
      parts.forEach((part, index) => part.style.setProperty('--enter', String(index)));
      root.replaceChildren(...parts);

      return true;
    },
  };
}
