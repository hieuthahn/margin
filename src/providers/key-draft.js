import { planFor } from './plan-access.js';

const detached = new WeakMap();

function acceptsKey (provider, next) {
  if (provider.browserLogin) return planFor(next)?.preset === 'openrouter';

  return URL.canParse(provider.baseUrl) && URL.canParse(next)
    && new URL(provider.baseUrl).origin === new URL(next).origin;
}

export function discardDetachedKey (provider) {
  detached.delete(provider);
}

export function editKeyDestination (provider, next, keys, isSaved) {
  const { id, baseUrl, browserLogin } = provider;
  const key = keys[id];
  if (key && !acceptsKey(provider, next)) {
    if (isSaved(provider, key)) detached.set(provider, { id, baseUrl, key, browserLogin });
    keys[id] = '';
    if (browserLogin) provider.browserLogin = undefined;
  } else if (!key) {
    const previous = detached.get(provider);
    if (previous && previous.baseUrl === next && isSaved(previous, previous.key)) {
      keys[id] = previous.key;
      if (previous.browserLogin) provider.browserLogin = true;
      detached.delete(provider);
    }
  }

  return keys[id] ?? '';
}
