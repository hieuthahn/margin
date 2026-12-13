import { loadProviderKeys, loadSettings, saveSettings } from '../settings.js';
import { withStorageLock } from '../storage-lock.js';

export function withProviderLock (work) {
  return withStorageLock('providers', work);
}

const providerFields = ['providers', 'providerChain', 'providerKeys', 'taskModels', 'providerMode', 'accountOrder', 'accountsOff', 'accountSelection'];

export async function providerSnapshot () {
  const stored = await chrome.storage.local.get(providerFields);

  return JSON.stringify(providerFields.map((field) => stored[field]));
}

export function openSettingsForm () {
  return withProviderLock(async () => {
    const [settings, keys, original] = await Promise.all([loadSettings(), loadProviderKeys(), providerSnapshot()]);
    let snapshot = original;

    function save (values, previous) {
      return withProviderLock(async () => {
        if (await providerSnapshot() !== snapshot) {
          const changes = Object.entries(values).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(previous[key]));
          if (changes.some(([key]) => providerFields.includes(key))) return 'conflict';
          if (changes.length) await chrome.storage.local.set(Object.fromEntries(changes));
          return 'refresh';
        }

        await saveSettings(values);
        snapshot = await providerSnapshot();
        return 'saved';
      });
    }

    return { settings, keys, save };
  });
}
