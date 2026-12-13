import { BUILTIN_ID, builtinAvailability, builtinSpeaks } from '../builtin-ai.js';
import { t } from '../i18n.js';
import { hostInstalled } from '../llm.js';
import { hasNative, requestOrigin } from '../permissions.js';
import { fetchModels } from '../providers.js';
import { isNativeProvider } from '../providers/catalog.js';
import { suggestModel } from '../providers/defaults.js';
import { buildChain, loadSettings } from '../settings.js';
import { signIn } from '../providers/plans.js';
import { providerSnapshot, withProviderLock } from '../providers/storage.js';

export async function inspectSetup () {
  const settings = await loadSettings();
  const chain = buildChain(settings, 'chat');
  if (chain.some(({ provider }) => settings.providers.some(({ id }) => id === provider))) return null;
  if (chain.some(({ provider }) => isNativeProvider(provider)) && await hasNative() && await hostInstalled()) return null;

  const { language } = settings;
  const availability = builtinAvailability(language);
  if (chain.some(({ provider }) => provider === BUILTIN_ID) && await availability !== 'unavailable') return null;

  return { language, availability };
}

export async function needsOnboarding () {
  return Boolean(await inspectSetup());
}

export function activateProvider (id, { provider, apiKey, automatic, snapshot } = {}) {
  return withProviderLock(async () => {
    if (snapshot && await providerSnapshot() !== snapshot) throw Error(t('plan.changed'));
    const [settings, saved] = await Promise.all([
      loadSettings(),
      chrome.storage.local.get(['providerKeys', 'modelOverride', 'providerChain', 'providerMode', 'firstAnswerAt']),
    ]);
    if (automatic && (saved.providerChain || saved.firstAnswerAt || saved.providerMode || saved.modelOverride || settings.providers.length
      || !builtinSpeaks(settings.language) || !automatic())) return false;

    const rest = settings.providerChain.filter((step) => step.id !== id);
    const native = rest.some((step) => step.enabled && isNativeProvider(step.id)) && await hasNative() && await hostInstalled();
    const providerChain = [
      { id, enabled: true },
      ...rest.map((step) => (isNativeProvider(step.id) && !native ? { ...step, enabled: false } : step)),
    ];
    if (automatic && !automatic()) return false;
    await chrome.storage.local.set({
      providerChain,
      ...(saved.modelOverride ? { modelOverride: null } : {}),
      ...(provider ? { providers: [...settings.providers, provider], providerKeys: { ...saved.providerKeys, [id]: apiKey } } : {}),
    });

    return true;
  });
}

export async function connectApi (preset, apiKey, onTiming) {
  if (!await requestOrigin(preset.baseUrl).catch(() => false)) {
    throw Error(t('onboard.denied', { host: new URL(preset.baseUrl).host }));
  }
  await saveApi(preset, apiKey, onTiming);
}

export async function connectRouter (preset) {
  const before = providerSnapshot();
  const current = async () => (await before) === await providerSnapshot();
  const [snapshot, apiKey] = await Promise.all([before, signIn(current)]).catch(async (error) => {
    if (!await current()) throw Error(t('plan.changed'));
    throw error;
  });
  await saveApi(preset, apiKey, null, snapshot);
}

async function saveApi (preset, apiKey, onTiming, snapshot) {
  let baseUrl = preset.baseUrl;
  if (preset.preset === 'gemini') {
    const { devGeminiBase } = await chrome.storage.local.get('devGeminiBase');
    if (/^http:\/\/127\.0\.0\.1:\d+\//.test(devGeminiBase ?? '')) baseUrl = devGeminiBase;
  }
  const { ids, details } = await fetchModels({ baseUrl, apiKey, kind: preset.kind, signal: AbortSignal.timeout(15000) });
  const gemini = preset.preset === 'gemini';
  const models = gemini ? ids.map((id) => id.replace(/^models\//, '')) : ids;
  if (gemini && models.length) onTiming();
  const { model: defaultModel } = await suggestModel({ preset: preset.preset, baseUrl, apiKey, models });
  if (!defaultModel) throw Error(t('onboard.noModel'));

  const id = `${preset.preset}-${crypto.randomUUID()}`;
  const provider = { id, preset: preset.preset, label: gemini ? 'Gemini' : preset.label, baseUrl, defaultModel, models };
  if (Object.keys(details).length) provider.modelDetails = details;
  if (snapshot) provider.browserLogin = true;
  await activateProvider(id, { provider, apiKey, snapshot });
}
