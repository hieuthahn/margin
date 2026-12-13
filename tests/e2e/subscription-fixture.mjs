import { chromium, chromePath, allSitesDir } from './paths.mjs';
import { ext } from './harness.mjs';

export const account = (key, plan, used = null) => ({ key, label: key, login: true, plan, used, resetsAt: Date.now() + 3_600_000 });
export const profiles = {
  chatgpt: [
    { key: 'default', label: 'default', login: false },
    { key: '.codex-api', label: '.codex-api', login: false },
    account('personal@example.test', 'Plus', 0.96),
    account('team@example.test', 'Team', 0.22),
    account('paused@example.test', 'Pro'),
  ],
  claude: [account('work@example.test', 'Max')],
};

export function mockSubscriptions ({ granted, reply, device }) {
  globalThis.allowed = granted;
  globalThis.reply = reply;
  globalThis.requests = [];
  globalThis.grants = 0;
  globalThis.LanguageModel = { availability: async () => device ? 'available' : 'unavailable' };
  chrome.permissions.contains = async (request) => request.permissions?.includes('nativeMessaging') && globalThis.allowed;
  chrome.permissions.request = async () => { globalThis.grants++; return globalThis.allowed; };
  chrome.runtime.connectNative = () => {
    let answer;
    return {
      onMessage: { addListener (fn) { answer = fn; } },
      onDisconnect: { addListener () {} },
      disconnect () {},
      postMessage (request) {
        globalThis.requests.push(request.type);
        if (request.type === 'ping') return queueMicrotask(() => answer({ type: 'pong' }));
        if (request.type !== 'list-accounts') throw Error('unexpected ' + request.type);
        if (globalThis.reply === 'hang') return;
        const result = globalThis.reply === 'error' ? { type: 'error', message: 'unavailable' } : { type: 'accounts', ...globalThis.reply };
        queueMicrotask(() => answer(result));
      },
    };
  };
}

export async function launch ({ granted = true, reply = profiles, storage = {}, device = false } = {}) {
  const context = await chromium.launchPersistentContext('', {
    executablePath: chromePath, headless: true, locale: 'vi-VN',
    viewport: { width: 390, height: 900 },
    args: [`--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
  });
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await sw.evaluate((stored) => chrome.storage.local.set({ browserTools: [], cliModels: { fetchedAt: Date.now() }, ...stored }), storage);
  await context.addInitScript(mockSubscriptions, { granted, reply, device });
  const open = async (path = 'panel.html') => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${ext}/${path}`);
    await page.waitForSelector(path.startsWith('panel') ? '.preset' : '.provider');
    return page;
  };
  const read = () => sw.evaluate(() => chrome.storage.local.get(['providerChain', 'providerKeys', 'providers', 'accountOrder', 'accountsOff', 'accountSelection', 'modelOverride']));
  return { context, sw, open, read };
}
