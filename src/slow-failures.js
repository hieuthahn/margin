import { isBuiltinProvider } from './builtin-ai.js';

const SLOW_MS = 3000;
const SKIP_MS = 120_000;
const failures = new Map();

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
function connectionOf (provider, { providers, providerKeys }) {
  return JSON.stringify([providers.find((item) => item.id === provider)?.baseUrl, providerKeys[provider]]);
}

/**
 * Remember a step whose provider kept the user waiting and then failed; a lost connection covers all its models.
 * @param {Step} step
 * @param {Error & { network?: boolean, status?: number, waitedMs?: number }} error
 * @param {Settings} settings
 * @returns {boolean} whether the failure was slow enough to remember
 */
export function rememberSlowFailure ({ provider, model }, error, settings) {
  const isOutage = error.network || error.status === 429 || error.status >= 500;
  if (!isOutage || !(error.waitedMs >= SLOW_MS)) {
    return false;
  }
  failures.set(provider, { model: error.network ? null : model, connection: connectionOf(provider, settings), reason: error.message, until: Date.now() + SKIP_MS });

  return true;
}

/**
 * Forget the slow failure of one provider, or every failure when none is named.
 * @param {string} [provider]
 */
export function forgetSlowFailures (provider) {
  if (provider) {
    failures.delete(provider);
  } else {
    failures.clear();
  }
}

/**
 * Move the steps that failed slowly in the last two minutes behind the others, keeping the user's order within each group.
 * Steps never move behind the built-in model, which reads no images and runs no tools.
 * @template {Step} T
 * @param {Array<T>} chain
 * @param {Settings} settings
 * @returns {{ chain: Array<T>, skipped: Array<{ provider: string, reason: string }> }} skipped names the steps passed over before the new first one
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
    skipped: passedOver.map(({ provider }) => ({ provider, reason: failures.get(provider).reason })),
  };
}
