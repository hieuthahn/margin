import { currentLocale } from './i18n.js';

/** Share of a usage window at which the native host moves a turn to the next account. */
export const SPENT_SHARE = 0.9;

/**
 * @typedef {{ key: string, label: string, used: number | null, resetsAt?: number | null }} CliAccount
 */

/**
 * Put a provider's accounts in the saved order, with accounts the order does not name after it in scan order.
 * @param {Array<CliAccount>} accounts
 * @param {Array<string>} order
 * @returns {Array<CliAccount>}
 */
export function orderAccounts (accounts, order) {
  const rank = (account) => (order.includes(account.key) ? order.indexOf(account.key) : order.length + accounts.indexOf(account));

  return [...accounts].sort((first, second) => rank(first) - rank(second));
}

/**
 * Tell whether an account's window is at the switch threshold and has not reset yet.
 * @param {CliAccount} account
 * @returns {boolean}
 */
export function isSpentAccount (account) {
  return account.used !== null && account.used >= SPENT_SHARE && (account.resetsAt ?? 0) > Date.now();
}

/**
 * Pick the account a new turn would run on: the first one in order with room, else the one that resets first.
 * @param {Array<CliAccount>} accounts already ordered, without the ones turned off
 * @returns {CliAccount | null}
 */
export function nextAccount (accounts) {
  return accounts.find((account) => !isSpentAccount(account)) ?? [...accounts].sort((first, second) => first.resetsAt - second.resetsAt)[0] ?? null;
}

/**
 * Say when a usage window resets: the time alone today, with the weekday on a later day.
 * @param {number} resetsAt
 * @returns {string}
 */
export function resetTime (resetsAt) {
  const when = new Date(resetsAt);
  const today = when.toDateString() === new Date().toDateString();

  return new Intl.DateTimeFormat(currentLocale(), { hour: 'numeric', minute: '2-digit', ...(today ? {} : { weekday: 'short' }) }).format(when);
}
