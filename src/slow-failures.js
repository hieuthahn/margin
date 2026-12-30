import { isBuiltinProvider } from './builtin-ai.js';

const SLOW_MS = 3000;
const SKIP_MS = 120_000;
const failures = new Map();
const forgottenAt = new Map();
let allForgottenAt = 0;
let forgetCount = 0;

/**
 * @typedef {{ provider: string, model: string }} Step
 * @typedef {{ providers: Array<{ id: string, baseUrl: string }>, providerKeys: Record<string, string> }} Settings
 */

/**
 * Name the address and key a provider runs with, so a changed one counts as a new provider.
 * @param {string} provider
 * @param {Settings} settings
 * @returns {string}
 */
export function connectionOf (provider, { providers, providerKeys }) {
  return JSON.stringify([providers.find((item) => item.id === provider)?.baseUrl, providerKeys[provider] ?? '']);
}

/**
 * Notice the providers that keep the user waiting in one turn until they fail or the user leaves; keep stores them once another one answered.
 * A lost connection covers every model of its provider, and a request that started before its provider was last forgotten does not count.
 * @param {Settings} settings
 * @returns {{ start: () => void, notice: (step: Step, error: { message: string, network?: boolean, status?: number, waitedMs?: number, left?: boolean }) => void, keep: () => void }}
 */
export function watchSlowFailures (settings) {
  const noticed = new Map();
  let countAtStart = forgetCount;

  return {
    start: () => {
      countAtStart = forgetCount;
    },
    notice: ({ provider, model }, error) => {
      const isOutage = error.left || error.network || error.status === 429 || error.status >= 500;
      if (isOutage && error.waitedMs >= SLOW_MS) {
        noticed.set(provider, { model: error.network ? null : model, connection: connectionOf(provider, settings), reason: error.message, left: Boolean(error.left), until: Date.now() + SKIP_MS, countAtStart });
      }
    },
    keep: () => {
      for (const [provider, { countAtStart: count, ...failure }] of noticed) {
        if (count >= Math.max(allForgottenAt, forgottenAt.get(provider) ?? 0)) {
          failures.set(provider, failure);
        }
      }
      noticed.clear();
    },
  };
}

/**
 * Forget the slow failure of one provider, or every failure when none is named.
 * @param {string} [provider]
 */
export function forgetSlowFailures (provider) {
  forgetCount += 1;
  if (provider) {
    failures.delete(provider);
    forgottenAt.set(provider, forgetCount);
  } else {
    failures.clear();
    allForgottenAt = forgetCount;
  }
}

/**
 * Move the steps that failed slowly in the last two minutes behind the others, keeping the user's order within each group.
 * Steps never move behind the built-in model, which reads no images and runs no tools.
 * @template {Step} T
 * @param {Array<T>} chain
 * @param {Settings} settings
 * @returns {{ chain: Array<T>, skipped: Array<{ provider: string, reason: string, left: boolean }> }} skipped names the steps passed over before the new first one
 */
export function putSlowFailuresLast (chain, settings) {
  const isDown = ({ provider, model }) => {
    const failure = failures.get(provider);

    return failure?.until > Date.now() && (failure.model ?? model) === model && failure.connection === connectionOf(provider, settings);
  };
  const builtinIndex = chain.findIndex((step) => isBuiltinProvider(step.provider));
  const movable = builtinIndex === -1 ? chain : chain.slice(0, builtinIndex);
  const working = movable.filter((step) => !isDown(step));
  if (working.length === 0) {
    return { chain, skipped: [] };
  }
  const passedOver = chain.slice(0, chain.indexOf(working[0]));

  return {
    chain: [...working, ...movable.filter(isDown), ...chain.slice(movable.length)],
    skipped: passedOver.map(({ provider }) => ({ provider, reason: failures.get(provider).reason, left: failures.get(provider).left })),
  };
}
