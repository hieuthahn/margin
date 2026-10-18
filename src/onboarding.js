import { BUILTIN_ID, builtinAvailability, builtinSpeaks, isBuiltinProvider, prepareBuiltin } from './builtin-ai.js';
import { t } from './i18n.js';
import { hostInstalled } from './llm.js';
import { isNativeProvider, listModels, PROVIDER_PRESETS } from './providers.js';
import { hasNative, requestNative, requestOrigin } from './permissions.js';
import { loadProviderKeys, loadSettings, saveModelOverride, saveProviderKeys, saveSettings } from './settings.js';

const GEMINI_KEY_URL = 'https://aistudio.google.com/apikey';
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
    const steps = element('ol', 'onboard-steps');
    const open = element('a', 'onboard-link', t('onboard.gemini.open'));
    open.href = GEMINI_KEY_URL;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    const stepOne = element('li', '');
    stepOne.append(open);
    const input = element('input', 'onboard-key');
    input.type = 'password';
    input.placeholder = t('onboard.gemini.paste');
    input.autocomplete = 'off';
    input.setAttribute('aria-label', t('onboard.gemini.paste'));
    const stepTwo = element('li', '');
    stepTwo.append(input);
    const connect = element('button', 'onboard-primary', t('onboard.gemini.connect'));
    connect.type = 'button';
    const stepThree = element('li', '');
    stepThree.append(connect);
    steps.append(stepOne, stepTwo, stepThree);
    const status = element('p', 'onboard-status');
    const privacy = element('p', 'onboard-note', t('onboard.gemini.privacy'));
    connect.addEventListener('click', async () => {
      const apiKey = input.value.trim();
      if (!apiKey) {
        status.textContent = t('onboard.gemini.needKey');
        input.focus();

        return;
      }
      const access = requestOrigin(preset.baseUrl).catch(() => false);
      busy = true;
      connect.disabled = true;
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
        await useFirst(id, { providers: [...settings.providers, provider] });
        busy = false;
        onReady();
      } catch (error) {
        busy = false;
        connect.disabled = false;
        status.textContent = t('onboard.gemini.failed', { error: error.message });
      }
    });
    card.append(steps, status, privacy);

    return card;
  };

  const cliCard = () => {
    const card = element('details', 'onboard-door onboard-advanced');
    const summary = element('summary', 'onboard-door-title', t('onboard.cli.title'));
    card.append(summary, element('p', 'onboard-door-body', t('onboard.cli.body')));
    hasNative().then((granted) => {
      if (granted) {
        return;
      }
      const button = element('button', 'onboard-primary', t('permission.allowNative'));
      button.type = 'button';
      button.addEventListener('click', async () => {
        if (await requestNative().catch(() => false)) {
          onReady();
        }
      });
      card.append(button);
    });

    return card;
  };

  return {
    async refresh () {
      if (busy) {
        return true;
      }
      const shown = await needsOnboarding();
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
      root.replaceChildren(
        element('p', 'onboard-title', t('onboard.title')),
        element('p', 'onboard-body', t('onboard.body')),
        ...doors,
        cliCard(),
      );

      return true;
    },
  };
}
