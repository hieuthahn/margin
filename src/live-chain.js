import { t } from './i18n.js';
import { loadSettingsAndKeys } from './settings.js';
import { connectionOf } from './slow-failures.js';

/**
 * Read the settings once and keep the steps whose provider is still on, with the address and key the turn started with.
 * A provider with a new address or key is dropped, since the turn holds its old model list and site access.
 * @template {{ provider: string }} T
 * @param {Array<T>} steps
 * @param {{ providers: Array<{ id: string, baseUrl: string }>, providerKeys: Record<string, string> }} request
 * @returns {Promise<{ steps: Array<T>, accounts: { accountOrder: Record<string, Array<string>>, accountsOff: Record<string, Array<string>>, accountSelection: Record<string, Array<string>> } }>}
 */
export async function readLiveSteps (steps, request) {
  const { settings, providerKeys } = await loadSettingsAndKeys();
  const { providers, providerChain, accountOrder, accountsOff, accountSelection } = settings;
  const enabled = new Set(providerChain.filter((step) => step.enabled).map((step) => step.id));

  return {
    steps: steps.filter(({ provider }) => enabled.has(provider) && connectionOf(provider, { providers, providerKeys }) === connectionOf(provider, request)),
    accounts: { accountOrder, accountsOff, accountSelection },
  };
}

/**
 * Refuse to go on with a provider the settings no longer allow since the turn started, else return the CLI accounts to use now.
 * @param {{ provider: string }} step
 * @param {Parameters<typeof readLiveSteps>[1]} request
 * @returns {Promise<Awaited<ReturnType<typeof readLiveSteps>>['accounts']>}
 */
export async function assertLive (step, request) {
  const { steps, accounts } = await readLiveSteps([step], request);
  if (steps.length === 0) {
    throw new Error(t('error.providerRemoved'));
  }

  return accounts;
}

/**
 * Build the check that runs before each request of a step, skipping the first one when nothing slow happened since the settings were read.
 * @param {{ provider: string }} step
 * @param {Parameters<typeof readLiveSteps>[1]} request
 * @param {{ justRead: boolean }} options
 * @returns {() => Promise<void>}
 */
export function checkBeforeSend (step, request, { justRead }) {
  let isFresh = justRead;

  return async () => {
    if (!isFresh) {
      await assertLive(step, request);
    }
    isFresh = false;
  };
}
