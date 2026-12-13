import { currentLocale, t } from './i18n.js';
import { providerFetch } from './providers-http.js';
import { planFor, readPlan } from './providers/plan-access.js';

const BALANCE_PATHS = Object.freeze({ deepseek: 'user/balance', openrouter: 'key', kimi: 'users/me/balance' });
const readings = new Map();
const READING_TTL_MS = 60_000;

function cacheReading (key, reading) {
  const entry = { reading, at: Date.now() };
  readings.set(key, entry);
  const forget = () => {
    if (readings.get(key) === entry) readings.delete(key);
  };
  reading.catch(forget);
  setTimeout(forget, READING_TTL_MS).unref?.();
}

export function checkPlan (plan, baseUrl, apiKey, signal) {
  const reading = readPlan(plan, apiKey, signal).then((body) => parseBalance(plan.preset, body, baseUrl));
  cacheReading(`${plan.preset}|${baseUrl}|${apiKey}`, reading);

  return reading;
}

/**
 * @typedef {{ kind: 'left' | 'spent', included?: boolean, amounts: Array<{ value: number, currency: string }> }} Balance
 */

/**
 * Read what an API key has left, or what it spent when the provider sets no cap; null when the provider cannot tell.
 * A failed or empty reading is forgotten at once and a good one after a minute, so a later call asks again.
 * @param {{ preset?: string, baseUrl: string, apiKey?: string }} provider
 * @returns {Promise<Balance | null>}
 */
export function readBalance ({ preset, baseUrl, apiKey }) {
  const path = BALANCE_PATHS[preset];
  const plan = planFor(baseUrl);
  if (!apiKey || !URL.canParse(baseUrl) || (!path && (!plan || plan.preset !== preset))) {
    return Promise.resolve(null);
  }
  const key = `${preset}|${baseUrl}|${apiKey}`;
  if (Date.now() - (readings.get(key)?.at ?? -Infinity) > READING_TTL_MS) {
    const request = path
      ? providerFetch(baseUrl, path, { apiKey }).then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      : readPlan(plan, apiKey);
    const reading = request.then((body) => parseBalance(preset, body, baseUrl) ?? Promise.reject(new Error('no balance')));
    cacheReading(key, reading);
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
  if (preset === 'poe') {
    const value = body.current_point_balance;

    return Number.isSafeInteger(value) ? { kind: 'left', amounts: [{ value, currency: 'points' }] } : null;
  }
  if (preset === 'venice') {
    const value = body.data?.balances?.BUNDLED_CREDITS;

    return Number.isFinite(value) && value > 0 ? { kind: 'left', included: true, amounts: [{ value, currency: 'USD' }] } : null;
  }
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
 * Format the balance in the reader's locale.
 * @param {Balance} balance
 * @returns {string}
 */
export function formatAmounts (balance) {
  return balance.amounts.map(({ value, currency }) => {
    if (currency === 'points') {
      return t('plan.points', { count: value.toLocaleString(currentLocale()) });
    }
    const amount = new Intl.NumberFormat(currentLocale(), { style: 'currency', currency }).format(value);

    return balance.included ? t('plan.included', { amount }) : amount;
  }).join(' · ');
}
