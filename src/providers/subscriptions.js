import { orderAccounts } from '../account-usage.js';
import { t } from '../i18n.js';
import { isMissingHost, listCliAccounts } from '../llm.js';
import { hasNative } from '../permissions.js';
import { loadSettings } from '../settings.js';
import { isNativeProvider, NATIVE_PROVIDERS } from './catalog.js';
import { providerSnapshot, withProviderLock } from './storage.js';

export async function readAccounts () {
  if (!await hasNative()) throw Error(t('error.nativeAccess'));
  try {
    return await listCliAccounts();
  } catch (error) {
    if (error.name === 'TimeoutError') throw error;
    if (isMissingHost(error)) throw Object.assign(Error(t('onboard.cli.missing')), { missing: true });
    throw Error(t('onboard.cli.failed'));
  }
}

export function enabledAccount (settings, id, account) {
  const selected = settings.accountSelection[id];

  return !settings.accountsOff[id]?.includes(account.key) && (!selected || (account.login && selected.includes(account.key)));
}

export async function discoverSubscriptions () {
  const snapshot = await providerSnapshot();
  const [settings, accounts] = await Promise.all([loadSettings(), readAccounts()]);
  const groups = settings.providerChain.filter(({ id }) => isNativeProvider(id)).map(({ id }) => ({
    id,
    profiles: orderAccounts((accounts[id] ?? []).filter((item) => item.login === true), settings.accountOrder[id] ?? []),
  })).filter(({ profiles }) => profiles.length);

  const outdated = Object.keys(NATIVE_PROVIDERS).some((id) => accounts[id]?.some((profile) => profile.login === undefined));

  return { snapshot, groups, settings, outdated, antigravity: accounts.installed?.antigravity === true };
}

export async function connectSubscriptions ({ snapshot }, selection) {
  const accounts = await readAccounts();
  const { accountSelection, accountsOff, providerChain } = await loadSettings();
  const enabled = [];
  const rest = [];
  for (const step of providerChain) {
    const { id } = step;
    if (!isNativeProvider(id)) {
      rest.push(step);
      continue;
    }
    const keys = selection[id] ?? [];
    if (!keys.length) {
      rest.push({ ...step, enabled: false });
      continue;
    }
    const profiles = accounts[id] ?? [];
    if (keys.some((key) => !profiles.some((row) => row.login === true && row.key === key))) {
      throw Error(t('onboard.cli.changed'));
    }
    enabled.push({ ...step, enabled: true });
    accountSelection[id] = keys;
    accountsOff[id] = [...new Set([...accountsOff[id], ...profiles.map(({ key }) => key)])].filter((key) => !keys.includes(key));
  }
  if (!enabled.length) throw Error(t('onboard.cli.changed'));
  await withProviderLock(async () => {
    if (await providerSnapshot() !== snapshot) throw Error(t('onboard.cli.changed'));
    await chrome.storage.local.set({ providerChain: [...enabled, ...rest], accountSelection, accountsOff });
  });
}
