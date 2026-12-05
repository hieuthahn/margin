import { currentLocale } from './i18n.js';
import { providerFetch } from './providers-http.js';

const BALANCE_PATHS = Object.freeze({ deepseek: 'user/balance', openrouter: 'key', kimi: 'users/me/balance' });
const readings = new Map();
const READING_TTL_MS = 60_000;

/**
 * @typedef {{ kind: 'left' | 'spent', amounts: Array<{ value: number, currency: string }> }} Balance
 */

/**
 * Read what an API key has left, or what it spent when the provider sets no cap; null when the provider cannot tell.
 * A failed or empty reading is forgotten at once and a good one after a minute, so a later call asks again.
 * @param {{ preset?: string, baseUrl: string, apiKey?: string }} provider
 * @returns {Promise<Balance | null>}
 */
export function readBalance ({ preset, baseUrl, apiKey }) {
  const path = BALANCE_PATHS[preset];
  if (!path || !apiKey || !URL.canParse(baseUrl)) {
    return Promise.resolve(null);
  }
  const key = `${preset}|${baseUrl}|${apiKey}`;
  if (Date.now() - (readings.get(key)?.at ?? -Infinity) > READING_TTL_MS) {
    const reading = providerFetch(baseUrl, path, { apiKey })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body) => parseBalance(preset, body, baseUrl) ?? Promise.reject(new Error('no balance')));
    const entry = { reading, at: Date.now() };
    readings.set(key, entry);
    reading.catch(() => readings.get(key) === entry && readings.delete(key));
  }

  return readings.get(key).reading.catch(() => null);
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
    const funded = infos.filter((entry) => Number(entry.total_balance) > 0);

    return balanceOf('left', (funded.length ? funded : infos.slice(0, 1)).map((entry) => [entry.total_balance, entry.currency]));
  }
  if (preset === 'kimi') {
    return body.code === 0 ? balanceOf('left', [[body.data?.available_balance, new URL(baseUrl).hostname.endsWith('.cn') ? 'CNY' : 'USD']]) : null;
  }
  const remaining = body.data?.effective_budget?.remaining_usd ?? body.data?.limit_remaining;

  return remaining === null || remaining === undefined ? balanceOf('spent', [[body.data?.usage, 'USD']]) : balanceOf('left', [[remaining, 'USD']]);
}

/**
 * Keep the amounts that are real numbers in an ISO currency, or null when none is.
 * @param {'left' | 'spent'} kind
 * @param {Array<[unknown, unknown]>} pairs value and currency
 * @returns {Balance | null}
 */
function balanceOf (kind, pairs) {
  const amounts = pairs
    .filter(([value, currency]) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && typeof currency === 'string' && /^[a-z]{3}$/i.test(currency))
    .map(([value, currency]) => ({ value: Number(value), currency: currency.toUpperCase() }));

  return amounts.length ? { kind, amounts } : null;
}

/**
 * Write a balance's amounts as money in the reader's locale, joined by a middle dot.
 * @param {Balance} balance
 * @returns {string}
 */
export function formatAmounts (balance) {
  return balance.amounts.map(({ value, currency }) => new Intl.NumberFormat(currentLocale(), { style: 'currency', currency }).format(value)).join(' · ');
}
