import { providerFetch } from './providers-http.js';

const BALANCE_PATHS = Object.freeze({ deepseek: 'user/balance', openrouter: 'key', kimi: 'users/me/balance' });
const readings = new Map();

/**
 * @typedef {{ kind: 'left' | 'spent', value: number, currency: string }} Balance
 */

/**
 * Read what an API key has left, or what it spent when the provider sets no cap; null when the provider cannot tell.
 * A failed reading is forgotten, so the next call asks again.
 * @param {{ preset?: string, baseUrl: string, apiKey?: string }} provider
 * @returns {Promise<Balance | null>}
 */
export function readBalance ({ preset, baseUrl, apiKey }) {
  const path = BALANCE_PATHS[preset];
  if (!path || !apiKey || !URL.canParse(baseUrl)) {
    return Promise.resolve(null);
  }
  const key = `${preset}|${baseUrl}|${apiKey}`;
  if (!readings.has(key)) {
    const reading = providerFetch(baseUrl, path, { apiKey })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body) => parseBalance(preset, body, baseUrl));
    readings.set(key, reading);
    reading.catch(() => readings.delete(key));
  }

  return readings.get(key).catch(() => null);
}

/**
 * Pick the balance out of a provider's billing reply.
 * @param {string} preset
 * @param {any} body
 * @param {string} baseUrl
 * @returns {Balance | null}
 */
export function parseBalance (preset, body, baseUrl) {
  if (preset === 'deepseek') {
    const infos = body.balance_infos ?? [];
    const info = infos.find((entry) => Number(entry.total_balance) > 0) ?? infos[0];

    return info ? amount('left', info.total_balance, info.currency) : null;
  }
  if (preset === 'kimi') {
    return body.code === 0 ? amount('left', body.data?.available_balance, new URL(baseUrl).hostname.endsWith('.cn') ? 'CNY' : 'USD') : null;
  }
  const remaining = body.data?.effective_budget?.remaining_usd ?? body.data?.limit_remaining;

  return remaining === null || remaining === undefined ? amount('spent', body.data?.usage, 'USD') : amount('left', remaining, 'USD');
}

/**
 * @param {'left' | 'spent'} kind
 * @param {unknown} value
 * @param {unknown} currency
 * @returns {Balance | null}
 */
function amount (kind, value, currency) {
  const number = Number(value);

  return value !== null && value !== undefined && Number.isFinite(number) && typeof currency === 'string' ? { kind, value: number, currency } : null;
}
