import { t } from './i18n.js';
import { listCliAccounts } from './llm.js';
import { buildDragHandle, makeSortable } from './sortable.js';

/**
 * Put a provider's accounts in the saved order, with accounts the order does not name after it in scan order.
 * @param {Array<{ key: string }>} accounts
 * @param {Array<string>} order
 * @returns {Array<{ key: string, label: string, used: number | null }>}
 */
export function orderAccounts (accounts, order) {
  const rank = (account) => (order.includes(account.key) ? order.indexOf(account.key) : order.length + accounts.indexOf(account));

  return [...accounts].sort((first, second) => rank(first) - rank(second));
}

/**
 * Mount the account priority lists shown under the Claude and ChatGPT rows.
 * @param {{ getState: () => { accountOrder: Record<string, Array<string>>, accountsOff: Record<string, Array<string>> }, onChange: () => void }} params
 * @returns {{ build: (providerId: string) => HTMLElement, load: (body: HTMLElement) => void }}
 */
export function mountAccounts ({ getState, onChange }) {
  let listing = null;
  let known = {};

  /**
   * Render one provider's accounts into its list, in the working order.
   * @param {HTMLElement} body
   * @param {Array<{ key: string, label: string, used: number | null }>} accounts
   */
  function renderList (body, accounts) {
    const providerId = body.dataset.provider;
    const ordered = orderAccounts(accounts, getState().accountOrder[providerId] ?? []);
    const off = getState().accountsOff[providerId] ?? [];
    const onCount = accounts.filter((account) => !off.includes(account.key)).length;
    const list = body.querySelector('.account-list');
    list.replaceChildren(...ordered.map((account, index) => {
      const item = document.createElement('li');
      item.className = 'account';
      item.dataset.id = account.key;
      const row = document.createElement('div');
      row.className = 'provider-row';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = !off.includes(account.key);
      toggle.disabled = toggle.checked && onCount === 1;
      toggle.title = toggle.disabled ? t('options.accountLastOn') : '';
      toggle.setAttribute('aria-label', t('options.enable', { name: account.label }));
      const name = document.createElement('div');
      name.className = 'provider-name';
      name.innerHTML = '<strong></strong>';
      name.querySelector('strong').textContent = account.label;
      if (account.used !== null) {
        const used = document.createElement('span');
        used.textContent = t('options.accountUsed', { percent: Math.round(account.used * 100) });
        name.append(used);
      }
      row.append(buildDragHandle(index, t('options.reorder', { name: account.label })), toggle, name);
      item.append(row);

      return item;
    }));
    body.querySelector('.hint').textContent = t(accounts.length > 1 ? 'options.accountsHint' : 'options.accountsSingle');
  }

  /**
   * Build the empty account body for a provider; its accounts arrive when it first opens.
   * @param {string} providerId
   * @returns {HTMLElement}
   */
  function build (providerId) {
    const body = document.createElement('div');
    body.className = 'provider-body accounts';
    body.dataset.provider = providerId;
    body.hidden = true;
    body.innerHTML = '<span class="hint"></span><ul class="account-list"></ul>';
    const list = body.querySelector('.account-list');
    list.addEventListener('change', (event) => {
      const key = event.target.closest('.account')?.dataset.id;
      if (!key) {
        return;
      }
      const off = (getState().accountsOff[providerId] ?? []).filter((item) => item !== key);
      getState().accountsOff[providerId] = event.target.checked ? off : [...off, key];
      renderList(body, known[providerId] ?? []);
      list.querySelector(`.account[data-id="${CSS.escape(key)}"] input`)?.focus();
      onChange();
    });
    makeSortable(list, {
      itemSelector: '.account',
      onMove: (from, to) => {
        const accounts = known[providerId] ?? [];
        const keys = orderAccounts(accounts, getState().accountOrder[providerId] ?? []).map((account) => account.key);
        const [key] = keys.splice(from, 1);
        keys.splice(to, 0, key);
        getState().accountOrder[providerId] = keys;
        renderList(body, accounts);
        onChange();
      },
    });

    return body;
  }

  /**
   * Ask the native host for the accounts once, then fill the opened body.
   * @param {HTMLElement} body
   */
  function load (body) {
    if (!listing) {
      listing = listCliAccounts();
      listing.then((accounts) => {
        known = accounts;
      }, () => {
        listing = null;
      });
    }
    const hint = body.querySelector('.hint');
    if (!body.querySelector('.account')) {
      hint.textContent = t('options.accountsLoading');
    }
    listing.then((accounts) => renderList(body, accounts[body.dataset.provider] ?? []), (error) => {
      hint.textContent = error.message;
    });
  }

  return { build, load };
}
