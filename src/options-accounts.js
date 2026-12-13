import { orderAccounts, resetTime } from './account-usage.js';
import { t } from './i18n.js';
import { hasNative, requestNative } from './permissions.js';
import { isNativeProvider } from './providers/catalog.js';
import { enabledAccount, readAccounts } from './providers/subscriptions.js';
import { buildDragHandle, makeSortable } from './sortable.js';

/**
 * Mount the account priority lists shown under the Claude and ChatGPT rows.
 */
export function mountAccounts ({ getState, onChange }) {
  const beforeActivation = new Map();
  let pending = null;
  let granted = false;
  let known = { message: '' };

  /**
   * Render one provider's accounts into its list, in the working order.
   * @param {HTMLElement} body
   * @param {Array<{ key: string, label: string, used: number | null }>} accounts
   */
  function renderList (body, accounts) {
    const providerId = body.dataset.provider;
    const ordered = orderAccounts(accounts, getState().accountOrder[providerId] ?? []);
    const active = (account) => enabledAccount(getState(), providerId, account);
    const onCount = accounts.filter(active).length;
    const list = body.querySelector('.account-list');
    list.replaceChildren(...ordered.map((account, index) => {
      const item = document.createElement('li');
      item.className = 'account';
      item.dataset.id = account.key;
      const row = document.createElement('div');
      row.className = 'provider-row';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = active(account);
      toggle.disabled = toggle.checked && onCount === 1;
      toggle.title = toggle.disabled ? t('options.accountLastOn') : '';
      toggle.setAttribute('aria-label', t('options.enable', { name: account.label }));
      const name = document.createElement('div');
      name.className = 'provider-name';
      name.innerHTML = '<strong></strong>';
      name.querySelector('strong').textContent = account.label;
      if (account.plan || account.login === false) {
        const plan = document.createElement('span');
        plan.textContent = account.plan ?? t('onboard.cli.manual');
        name.append(plan);
      }
      if (Number.isFinite(account.used)) {
        const used = document.createElement('span');
        used.textContent = [t('options.accountUsed', { percent: Math.round(account.used * 100) }), account.resetsAt && t('options.accountResets', { time: resetTime(account.resetsAt) })].filter(Boolean).join(' · ');
        name.append(used);
      }
      row.append(buildDragHandle(index, t('options.reorder', { name: account.label })), toggle, name);
      item.append(row);

      return item;
    }));
    const outdated = known[providerId]?.some(({ login }) => login === undefined);
    const hint = accounts.length > 1 ? 'options.accountsHint' : 'options.accountsSingle';
    body.querySelector('.hint').textContent = t(outdated ? 'onboard.cli.upgrade' : accounts.length ? hint : 'onboard.cli.empty');
  }

  function build (providerId) {
    const body = document.createElement('div');
    body.className = 'provider-body accounts';
    body.dataset.provider = providerId;
    body.hidden = true;
    body.innerHTML = '<span class="hint"></span><ul class="account-list"></ul>';
    const list = body.querySelector('.account-list');
    const scan = document.createElement('button');
    scan.type = 'button';
    scan.className = 'ghost';
    scan.textContent = t('onboard.cli.rescan');
    scan.addEventListener('click', () => refresh(true));
    body.append(scan);
    list.addEventListener('change', (event) => {
      const key = event.target.closest('.account')?.dataset.id;
      if (!key) {
        return;
      }
      const off = (getState().accountsOff[providerId] ?? []).filter((item) => item !== key);
      getState().accountsOff[providerId] = event.target.checked ? off : [...off, key];
      const selected = getState().accountSelection[providerId];
      if (selected) {
        beforeActivation.delete(providerId);
        getState().accountSelection[providerId] = event.target.checked ? [...selected, key] : selected.filter((item) => item !== key);
      }
      load(body);
      list.querySelector(`.account[data-id="${CSS.escape(key)}"] input`)?.focus();
      onChange();
    });
    makeSortable(list, {
      itemSelector: '.account',
      onMove: (from, to) => {
        const accounts = visible(providerId);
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

  function legacy (id) {
    const state = getState();

    return state.alreadyEnabled.has(id) && !state.accountSelection[id];
  }

  function visible (id) {
    const accounts = known[id] ?? [];

    return legacy(id) ? accounts : accounts.filter(({ login }) => login === true);
  }

  function selectedKeys (id) {
    if (pending) return [];
    const state = getState();

    return visible(id).filter((row) => enabledAccount(state, id, row)).map(({ key }) => key);
  }

  function setEnabled (id, enabled) {
    const { alreadyEnabled, accountSelection } = getState();
    if (alreadyEnabled.has(id)) return enabled;
    if (!enabled) {
      if (beforeActivation.has(id)) {
        const previous = beforeActivation.get(id);
        if (previous) accountSelection[id] = previous;
        else delete accountSelection[id];
        beforeActivation.delete(id);
      }

      return false;
    }
    const keys = selectedKeys(id);
    if (!keys.length) return false;
    beforeActivation.set(id, accountSelection[id]);
    accountSelection[id] = keys;

    return true;
  }

  function saveProblem () {
    const state = getState();
    for (const { id, enabled } of state.chain) {
      if (!enabled || !isNativeProvider(id) || state.alreadyEnabled.has(id)) continue;
      if (pending) return t('options.waitForAccounts');
      if (!state.accountSelection[id]?.length || !selectedKeys(id).length) return t('onboard.cli.changed');
    }

    return '';
  }

  function saved (chain) {
    beforeActivation.clear();
    const state = getState();
    state.alreadyEnabled = new Set(chain.filter((step) => step.enabled).map((step) => step.id));
    document.querySelectorAll('.accounts').forEach(load);
  }

  function load (body) {
    const id = body.dataset.provider;
    const count = known[id]?.filter(({ login }) => login).length;
    const provider = body.closest('.provider');
    const toggle = provider.querySelector('[data-field="enabled"]');
    toggle.disabled = !toggle.checked && !getState().alreadyEnabled.has(id) && !selectedKeys(id).length;
    const meta = provider.querySelector('.provider-name span');
    meta.textContent = count ? t('onboard.cli.count', { count }) : t('options.cliMeta');
    const scan = body.querySelector('.ghost');
    scan.textContent = t(granted ? 'onboard.cli.rescan' : 'permission.allowNative');
    scan.disabled = Boolean(pending);
    if (known[id]) renderList(body, visible(id));
    else {
      body.querySelector('.account-list').replaceChildren();
      body.querySelector('.hint').textContent = pending ? t('options.accountsLoading') : known.message;
    }
  }

  function refresh (manual = false) {
    if (!document.querySelector('.accounts')) return;
    if (!pending) {
      const permission = manual && !granted ? requestNative() : hasNative();
      pending = permission.catch(() => false).then((allowed) => {
        granted = allowed;
        if (!allowed) throw Error(t('error.nativeAccess'));
        return readAccounts();
      }).then((accounts) => {
        known = accounts;
      }).catch((error) => {
        known = { message: error.message };
      }).finally(() => {
        pending = null;
        document.querySelectorAll('.accounts').forEach(load);
      });
    }
    document.querySelectorAll('.accounts').forEach(load);
  }

  return { build, load, refresh, setEnabled, saveProblem, saved };
}
