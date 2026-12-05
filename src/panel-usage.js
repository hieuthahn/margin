import { isSpentAccount, nextAccount, orderAccounts, resetTime } from './account-usage.js';
import { currentLocale, t } from './i18n.js';
import { listCliAccounts } from './llm.js';
import { compactCount, paintBarExpanded } from './panel-bar.js';
import { usageChip, usagePop } from './panel-dom.js';
import { state } from './panel-state.js';
import { reachableChain } from './panel-turn.js';
import { formatAmounts, readBalance } from './provider-balance.js';
import { isNativeProvider } from './providers.js';
import { buildChain, loadProviderKeys, loadSettings, providerLabel } from './settings.js';

const ACCOUNTS_TTL_MS = 30_000;
const RING_SVG = '<svg class="usage-ring" viewBox="0 0 16 16" aria-hidden="true"><circle class="usage-ring-track" cx="8" cy="8" r="6"/><circle class="usage-ring-fill" cx="8" cy="8" r="6" pathLength="100"/></svg><span class="usage-text"></span>';
let accountsAsk = null;
let renders = 0;
let resetTimer = 0;
let shown = { provider: null, quota: null };

/**
 * @typedef {{ kind: 'plan', label: string, accounts: Array<import('./account-usage.js').CliAccount>, next: import('./account-usage.js').CliAccount | null }
 *   | { kind: 'balance', balance: import('./provider-balance.js').Balance }} Quota
 */

/**
 * Ask the native host for the signed-in accounts and the one each provider runs next, reusing a recent answer to the same question.
 * @param {object} request the chat's sessions with the saved account order and switches
 * @param {boolean} fresh
 * @returns {Promise<Awaited<ReturnType<typeof listCliAccounts>> | null>}
 */
function cliAccounts (request, fresh) {
  const key = JSON.stringify(request);
  if (fresh || accountsAsk?.key !== key || Date.now() - accountsAsk.at > ACCOUNTS_TTL_MS) {
    accountsAsk = { key, at: Date.now(), reply: listCliAccounts(request).catch(() => null) };
  }

  return accountsAsk.reply;
}

/**
 * Read the quota of a provider: its plan accounts, or its API key balance.
 * @param {Awaited<ReturnType<typeof loadSettings>>} settings
 * @param {string} provider
 * @param {boolean} fresh
 * @returns {Promise<Quota | null>}
 */
async function readQuota (settings, provider, fresh) {
  if (isNativeProvider(provider)) {
    const off = settings.accountsOff[provider] ?? [];
    const reply = await cliAccounts({ sessions: state.conversation?.sessions ?? {}, accountOrder: settings.accountOrder, accountsOff: settings.accountsOff }, fresh);
    const current = (account) => ((account.resetsAt ?? 0) > Date.now() ? account : { ...account, used: null, resetsAt: null });
    const accounts = orderAccounts(reply?.[provider] ?? [], settings.accountOrder[provider] ?? []).filter((account) => !off.includes(account.key)).map(current);
    const next = accounts.find((account) => account.key === reply?.next?.[provider]) ?? nextAccount(accounts);

    return accounts.length ? { kind: 'plan', label: providerLabel(settings, provider), accounts, next } : null;
  }
  const saved = settings.providers.find((item) => item.id === provider);
  const balance = saved ? await readBalance({ ...saved, apiKey: (await loadProviderKeys())[provider] }) : null;

  return balance ? { kind: 'balance', balance } : null;
}

/**
 * Read the plan again just after the soonest of its windows resets.
 * @param {Quota | null} quota
 */
function scheduleReset (quota) {
  clearTimeout(resetTimer);
  const soonest = Math.min(...(quota?.kind === 'plan' ? quota.accounts : []).map((account) => account.resetsAt ?? Infinity));
  if (Number.isFinite(soonest)) {
    resetTimer = setTimeout(() => renderUsage({ fresh: true }), Math.min(soonest - Date.now() + 1000, 2 ** 31 - 1));
  }
}

/**
 * Sum the tokens of the open conversation, with those of its last reply.
 * @returns {{ last: { input: number, output: number }, total: number } | null}
 */
function chatTokens () {
  const replies = (state.conversation?.messages ?? []).filter((message) => message.usage);
  const last = replies.at(-1)?.usage;

  return last ? { last, total: replies.reduce((sum, message) => sum + message.usage.input + message.usage.output, 0) } : null;
}

/**
 * Show the quota of the provider in use, or the chat tokens when it has none, and fill the usage popover.
 * @param {{ fresh?: boolean }} [options] fresh asks the native host again, as after a turn
 * @returns {Promise<void>}
 */
export async function renderUsage ({ fresh = false } = {}) {
  const render = ++renders;
  const tokens = chatTokens();
  const settings = await loadSettings();
  const provider = (await reachableChain(buildChain(settings, 'chat', state.modelOverride)))[0]?.provider ?? null;
  if (render !== renders) {
    return;
  }
  paint(provider === shown.provider ? shown.quota : null, tokens);
  const quota = provider ? await readQuota(settings, provider, fresh) : null;
  if (render === renders) {
    shown = { provider, quota };
    paint(quota, tokens);
    scheduleReset(quota);
  }
}

/**
 * Draw the chip and the popover from one reading.
 * @param {Quota | null} quota
 * @param {ReturnType<typeof chatTokens>} tokens
 */
function paint (quota, tokens) {
  const next = quota?.kind === 'plan' ? quota.next : null;
  const percent = next && next.used !== null ? Math.round(next.used * 100) : null;
  const balance = quota?.kind === 'balance' ? quota.balance : null;
  const money = balance ? formatAmounts({ ...balance, amounts: balance.amounts.slice(0, 1) }) : null;
  const tokenText = tokens ? `↑${compactCount(tokens.last.input)} ↓${compactCount(tokens.last.output)}` : null;
  if (!usageChip.querySelector('.usage-ring')) {
    usageChip.innerHTML = RING_SVG;
  }
  const spentText = balance?.kind === 'spent' ? t('options.balanceSpent', { amount: money }) : null;
  usageChip.querySelector('.usage-text').textContent = percent !== null ? `${percent}%` : spentText ?? money ?? tokenText ?? '';
  usageChip.classList.toggle('has-ring', percent !== null);
  usageChip.classList.toggle('is-spent', percent !== null && isSpentAccount(next));
  usageChip.querySelector('.usage-ring-fill').setAttribute('stroke-dasharray', `${percent ?? 0} 100`);
  usageChip.setAttribute('aria-label', percent !== null ? t('usage.ring', { account: next.label, percent }) : spentText ?? (money ? t('options.balanceLeft', { amount: money }) : tokens ? t('bar.usage', countsOf(tokens)) : ''));
  usageChip.hidden = percent === null && !money && !tokenText;
  if (usageChip.hidden && usagePop.matches(':popover-open')) {
    usagePop.hidePopover();
  }
  usagePop.replaceChildren(...(quota?.kind === 'plan' ? planSection(quota) : []), ...(balance ? balanceSection(balance) : []), ...(tokens ? tokenSection(tokens) : []));
  paintBarExpanded();
}

/**
 * Write the token counts in the reader's locale.
 * @param {NonNullable<ReturnType<typeof chatTokens>>} tokens
 * @returns {{ input: string, output: string, total: string }}
 */
function countsOf (tokens) {
  const format = (count) => count.toLocaleString(currentLocale());

  return { input: format(tokens.last.input), output: format(tokens.last.output), total: format(tokens.total) };
}

/**
 * Build a section heading for the usage popover.
 * @param {string} text
 * @returns {HTMLElement}
 */
function heading (text) {
  return Object.assign(document.createElement('p'), { className: 'tools-title', textContent: text });
}

/**
 * List the plan's accounts with a meter each, marking the one the next turn uses.
 * @param {Extract<Quota, { kind: 'plan' }>} quota
 * @returns {Array<HTMLElement>}
 */
function planSection (quota) {
  const list = document.createElement('ul');
  list.className = 'usage-accounts';
  list.append(...quota.accounts.map((account) => {
    const item = document.createElement('li');
    item.className = 'usage-account';
    item.classList.toggle('is-spent', isSpentAccount(account));
    item.setAttribute('aria-current', String(account === quota.next));
    item.innerHTML = '<span class="usage-name"></span><span class="usage-meter"><span class="usage-meter-fill"></span></span><span class="usage-detail"></span>';
    item.querySelector('.usage-name').textContent = account.label;
    item.querySelector('.usage-meter').hidden = account.used === null;
    item.querySelector('.usage-meter-fill').style.inlineSize = `${Math.round((account.used ?? 0) * 100)}%`;
    item.querySelector('.usage-detail').textContent = account.used === null ? t('usage.noReading') : [t('options.accountUsed', { percent: Math.round(account.used * 100) }), account.resetsAt && t('options.accountResets', { time: resetTime(account.resetsAt) })].filter(Boolean).join(' · ');

    return item;
  }));

  return [heading(quota.label), list];
}

/**
 * Show what the API key has left or has spent.
 * @param {import('./provider-balance.js').Balance} balance
 * @returns {Array<HTMLElement>}
 */
function balanceSection (balance) {
  const line = Object.assign(document.createElement('p'), { className: 'usage-line', textContent: t(balance.kind === 'left' ? 'options.balanceLeft' : 'options.balanceSpent', { amount: formatAmounts(balance) }) });

  return [heading(t('usage.balance')), line];
}

/**
 * Show the tokens of the last reply and of the whole chat.
 * @param {NonNullable<ReturnType<typeof chatTokens>>} tokens
 * @returns {Array<HTMLElement>}
 */
function tokenSection (tokens) {
  return [heading(t('usage.chat')), Object.assign(document.createElement('p'), { className: 'usage-line', textContent: t('bar.usage', countsOf(tokens)) })];
}

/**
 * Place the usage popover above its chip, inside the panel, and read the quota again as it opens.
 */
export function wireUsagePop () {
  usagePop.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') {
      usagePop.style.bottom = `${innerHeight - usageChip.getBoundingClientRect().top + 6}px`;
      usagePop.style.left = `${Math.max(8, usageChip.getBoundingClientRect().left)}px`;
    }
  });
  usagePop.addEventListener('toggle', (event) => {
    if (event.newState === 'open') {
      usagePop.style.left = `${Math.max(8, Math.min(usageChip.getBoundingClientRect().left, innerWidth - usagePop.offsetWidth - 8))}px`;
      renderUsage();
    }
  });
}
