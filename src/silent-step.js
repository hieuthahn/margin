import { builtinAvailability, isBuiltinProvider } from './builtin-ai.js';
import { hasNative, hasOrigin } from './permissions.js';
import { isNativeProvider, PROVIDER_PRESETS } from './providers/catalog.js';
import { enabledAccount } from './providers/subscriptions.js';

/**
 * @typedef {{ provider: string, model: string, effort?: string }} Step
 */

/**
 * Tell whether a CLI may have an account to run on, as far as the settings and the last answer of the host say.
 * @param {string} provider
 * @param {Parameters<typeof import('./llm.js').streamReply>[0]} request
 * @returns {Promise<boolean>}
 */
async function mayHaveAccount (provider, { accountSelection = {}, accountsOff = {}, knownAccounts }) {
  const isOn = (account) => enabledAccount({ accountSelection, accountsOff }, provider, account);
  const accounts = (await knownAccounts?.())?.[provider] ?? accountSelection[provider]?.map((key) => ({ key, login: true }));

  return !accounts || accounts.some(isOn);
}

/**
 * Tell whether the user can use a step now; the built-in model reads no images, so it does not count for a message with one.
 * @param {Step} step
 * @param {Parameters<typeof import('./llm.js').streamReply>[0]} request
 * @returns {Promise<boolean>}
 */
async function isUsable ({ provider }, request) {
  const { providers, providerKeys, content, language } = request;
  if (isBuiltinProvider(provider)) {
    const hasImage = Array.isArray(content) && content.some((block) => block.type === 'image');

    return !hasImage && await builtinAvailability(language) === 'available';
  }
  if (isNativeProvider(provider)) {
    return await hasNative() && mayHaveAccount(provider, request);
  }
  const config = providers.find((item) => item.id === provider);
  const preset = PROVIDER_PRESETS.find((item) => item.preset === config?.preset);
  const needsKey = Boolean(preset?.keyUrl) && preset.baseUrl === config.baseUrl.replace(/\/+$/, '');

  return Boolean(config) && !(needsKey && !providerKeys[provider]) && hasOrigin(config.baseUrl);
}

/**
 * Watch one step of a chain, which the user may leave for a later one until its provider sends any output.
 * @param {Array<Step>} laterSteps
 * @param {Parameters<typeof import('./llm.js').streamReply>[0]} request
 * @returns {{ signal: AbortSignal, noteOutput: () => void, findNext: () => Promise<Step | null>, leave: (next: Step | null) => void, leftFor: () => Step | null }}
 */
export function watchSilentStep (laterSteps, request) {
  const controller = new AbortController();
  let hasOutput = false;
  let target = null;

  return {
    signal: AbortSignal.any([request.signal, controller.signal]),
    noteOutput: () => {
      if (!hasOutput && !controller.signal.aborted) {
        hasOutput = true;
        request.onEvent({ type: 'output' });
      }
    },
    findNext: async () => {
      for (const step of laterSteps) {
        if (await isUsable(step, request)) {
          return step;
        }
      }

      return null;
    },
    leave: (next) => {
      if (next && !hasOutput && !controller.signal.aborted && !request.signal.aborted) {
        target = next;
        controller.abort(new DOMException('Left', 'AbortError'));
      }
    },
    leftFor: () => target,
  };
}
