import { t } from './i18n.js';
import { linkDisclosure, setDisclosure } from './options-disclosure.js';
import { isBuiltinProvider } from './builtin-ai.js';
import { requestOrigin } from './permissions.js';
import { describePreset, PROVIDER_PRESETS, providerKind } from './providers/catalog.js';
import { fetchModels } from './providers.js';
import { providerErrorMessage } from './providers-http.js';
import { discardDetachedKey, editKeyDestination } from './providers/key-draft.js';
import { planFor } from './providers/plan-access.js';
import { canSignIn, creditsLink, signIn } from './providers/plans.js';
import { suggestModel } from './providers/defaults.js';
import { exposesSecret } from './secure-url.js';
import { cleanKey } from './settings.js';
import { formatAmounts, readBalance } from './provider-balance.js';
import { buildDragHandle, makeSortable } from './sortable.js';

/**
 * Tell whether a key would travel where others can read it, which holds for anything but https and this computer.
 * @param {string} baseUrl
 * @param {string} key
 * @returns {boolean}
 */
export function sendsKeyInClear (baseUrl, key) {
  return Boolean(key?.trim()) && exposesSecret(baseUrl);
}

const testRuns = new WeakMap();

/**
 * Mount the ordered provider list: drag to reorder, switch on or off, and edit or test an API provider.
 * @param {{
 *   root: HTMLElement,
 *   getState: () => object,
 *   findProvider: (id: string) => object | undefined,
 *   labelOf: (id: string) => string,
 *   buildModelPicker: (providerId: string, options: object) => HTMLElement,
 *   accounts: ReturnType<typeof import('./options-accounts.js').mountAccounts>,
 *   tasks: ReturnType<typeof import('./options-tasks.js').mountTaskTable>,
 *   onChange: () => void,
 * }} params
 * @returns {{ render: () => void, add: (presetId: string) => void }}
 */
export function mountProviderList ({ root, getState, findProvider, labelOf, buildModelPicker, accounts, tasks, onChange, isSaved }) {
  const openEditors = new Set();
  const balanceAsks = new WeakMap();

  /**
   * Build a labelled input bound to one field of an API provider.
   * @param {string} caption
   * @param {HTMLElement} input
   * @returns {HTMLElement}
   */
  function buildField (caption, input) {
    const label = document.createElement(input instanceof HTMLInputElement ? 'label' : 'div');
    label.className = 'field';
    label.append(caption, input);

    return label;
  }

  /**
   * Build an input element bound to a provider field.
   * @param {{ field: string, value: string, type?: string, placeholder?: string }} options
   * @returns {HTMLInputElement}
   */
  function buildInput ({ field, value, type = 'text', placeholder = '' }) {
    const input = document.createElement('input');
    input.type = type;
    input.value = value;
    input.placeholder = placeholder;
    input.dataset.field = field;
    input.autocomplete = 'off';
    input.spellcheck = false;

    return input;
  }

  /**
   * Refresh every model picker that suggests models of an API provider.
   * @param {string} providerId
   * @param {Array<string>} models
   */
  function refreshModelPickers (providerId, models) {
    for (const picker of document.querySelectorAll(`.dd[data-models-of="${providerId}"]`)) {
      picker.setOptions(models);
    }
  }

  /**
   * Build the editor shown under an API provider row.
   * @param {ReturnType<typeof findProvider>} provider
   * @returns {HTMLDivElement}
   */
  function buildEditor (provider) {
    const preset = PROVIDER_PRESETS.find((item) => item.preset === provider.preset);
    const body = document.createElement('div');
    body.className = 'provider-body';
    body.hidden = !openEditors.has(provider.id);

    const test = document.createElement('div');
    test.className = 'provider-test';
    test.innerHTML = '<button type="button" class="ghost" data-action="test"></button><span class="result"></span>';
    test.querySelector('button').textContent = t('options.test');

    body.append(
      buildField(t('options.fieldName'), buildInput({ field: 'label', value: provider.label })),
      buildField(t('options.fieldBaseUrl'), buildInput({ field: 'baseUrl', value: provider.baseUrl, type: 'url', placeholder: 'https://…/v1' })),
      buildField(t('options.fieldKey'), buildInput({ field: 'key', value: getState().keys[provider.id] ?? '', type: 'password', placeholder: preset?.local ? t('options.keyLocal') : t('options.keyPaste') })),
      buildField(t('options.fieldDefaultModel'), buildModelPicker(provider.id, { value: provider.defaultModel ?? '', placeholder: t('options.loadModels'), dataset: { field: 'defaultModel' }, label: t('options.defaultModelOf', { name: provider.label }) })),
      test,
    );

    if (preset && canSignIn(preset)) {
      const login = document.createElement('button');
      login.type = 'button';
      login.className = 'ghost plan-signin';
      login.textContent = t('plan.signin');
      login.hidden = !canSignIn(provider) || Boolean(getState().keys[provider.id]);
      login.addEventListener('click', () => testProvider(provider.id, body.closest('.provider'), login));
      test.before(login);
    }
    const presetHint = preset ? describePreset(preset).hint : '';
    if (presetHint || preset?.keyUrl) {
      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = presetHint;
      if (preset.keyUrl) {
        const link = document.createElement('a');
        link.href = preset.keyUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = t('options.getKey');
        hint.append(presetHint ? ' ' : '', link);
      }
      if (provider.preset === 'gemini') hint.append(' · ', creditsLink());
      body.append(hint);
    }

    return body;
  }

  /**
   * Render the ordered provider list from the working getState().
   */
  function renderProviders () {
    const items = getState().chain.map((step, index) => {
      const provider = findProvider(step.id);
      const item = document.createElement('li');
      item.className = 'provider';
      item.dataset.id = step.id;

      const row = document.createElement('div');
      row.className = 'provider-row';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = step.enabled;
      toggle.dataset.field = 'enabled';
      toggle.setAttribute('aria-label', t('options.enable', { name: labelOf(step.id) }));
      const name = document.createElement('div');
      name.className = 'provider-name';
      name.innerHTML = '<strong></strong><span></span>';
      name.querySelector('strong').textContent = labelOf(step.id);
      name.querySelector('span').textContent = provider ? provider.baseUrl || t('options.noBaseUrl') : t(isBuiltinProvider(step.id) ? 'options.builtinMeta' : 'options.cliMeta');
      row.append(buildDragHandle(index, t('options.reorder', { name: labelOf(step.id) })), toggle, name);

      const cli = !provider && !isBuiltinProvider(step.id);
      const buttons = [
        ...(provider ? [['edit', openEditors.has(step.id) ? t('options.collapse') : t('options.edit'), '', false], ['remove', t('options.remove'), '', false]] : []),
        ...(cli ? [['accounts', openEditors.has(step.id) ? t('options.collapse') : t('options.accounts'), '', false]] : []),
      ];
      for (const [action, text, title, disabled] of buttons) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.action = action;
        button.textContent = text;
        button.disabled = disabled;
        if (title) {
          button.title = title;
        }
        if (action === 'remove') {
          button.className = 'danger';
        }
        row.append(button);
      }

      item.append(row);
      if (provider) {
        item.append(buildEditor(provider));
        linkDisclosure(row.querySelector('[data-action="edit"]'), item.querySelector('.provider-body'), name.querySelector('strong'));
      } else if (cli) {
        const body = accounts.build(step.id);
        item.append(body);
        linkDisclosure(row.querySelector('[data-action="accounts"]'), body, name.querySelector('strong'));
        setDisclosure(row.querySelector('[data-action="accounts"]'), body, openEditors.has(step.id), 'options.accounts');
      }

      return item;
    });
    root.replaceChildren(...items);
    accounts.refresh();
    showBalances();
  }

  /**
   * Show the balance of each provider whose base URL and key are saved, so a redraw never sends a key to an address still being typed.
   * @param {Iterable<HTMLElement>} [items]
   */
  function showBalances (items = root.querySelectorAll('.provider')) {
    for (const item of items) {
      const provider = findProvider(item.dataset.id);
      if (provider && isSaved(provider, getState().keys[provider.id])) {
        showBalance(item, provider);
      }
    }
  }

  /**
   * Show under the provider's name what its API key has left or spent, when the provider reports it.
   * @param {HTMLElement} item
   * @param {{ id: string, preset?: string, baseUrl: string }} provider
   */
  function showBalance (item, provider) {
    const ask = {};
    balanceAsks.set(item, ask);
    readBalance({ ...provider, apiKey: getState().keys[provider.id] }).then((balance) => {
      const name = item.querySelector('.provider-name');
      if (balanceAsks.get(item) !== ask || !name) {
        return;
      }
      if (!balance) {
        clearBalance(item);

        return;
      }
      const line = name.querySelector('.provider-balance') ?? name.appendChild(document.createElement('span'));
      line.className = 'provider-balance';
      line.textContent = t(balance.kind === 'left' ? 'options.balanceLeft' : 'options.balanceSpent', { amount: formatAmounts(balance) });
    }).catch(() => {});
  }

  /**
   * Drop the balance line and any reading still on its way, once the key or base URL it belongs to changes.
   * @param {HTMLElement} item
   */
  function clearBalance (item) {
    balanceAsks.delete(item);
    item.querySelector('.provider-balance')?.remove();
  }

  /**
   * Add an API provider from a preset and open its editor.
   * @param {string} presetId
   */
  function addProvider (presetId) {
    const preset = PROVIDER_PRESETS.find((item) => item.preset === presetId);
    const id = `${preset.preset}-${Date.now().toString(36)}`;
    getState().providers.push({ id, preset: preset.preset, label: describePreset(preset).label, baseUrl: preset.baseUrl, defaultModel: '', models: [] });
    getState().chain.push({ id, enabled: true });
    for (const task of Object.keys(getState().taskModels)) {
      getState().taskModels[task][id] = { model: '' };
    }
    openEditors.add(id);
    renderProviders();
    tasks.render();
    root.querySelector(`[data-id="${id}"] [data-field="key"]`)?.focus();
    onChange();
  }

  /**
   * Fetch the model list of an API provider and show the outcome.
   * @param {string} id
   * @param {HTMLElement} item
   * @param {HTMLButtonElement} [login]
   * @returns {Promise<void>}
   */
  async function testProvider (id, item, login) {
    const provider = findProvider(id);
    const { baseUrl } = provider;
    let apiKey = getState().keys[id] ?? '';
    if (login && (!canSignIn(provider) || apiKey || login.disabled)) return;
    const result = item.querySelector('.result');
    const run = (testRuns.get(provider) ?? 0) + 1;
    testRuns.set(provider, run);
    const isStale = () => findProvider(id) !== provider || testRuns.get(provider) !== run;
    result.className = 'result';
    result.textContent = t(login ? 'plan.signing' : 'options.testing');
    try {
      if (login) {
        login.disabled = true;
        apiKey = await signIn(() => !isStale() && item.isConnected);
      }
      const granted = login || await requestOrigin(baseUrl).catch(() => false);
      if (isStale()) {
        return;
      }
      if (!granted && URL.canParse(baseUrl)) {
        result.classList.add('fail');
        result.textContent = t('options.testNoAccess', { host: new URL(baseUrl).host });

        return;
      }
      if (planFor(baseUrl)) clearBalance(item);
      const { ids: models, details } = await fetchModels({ baseUrl, apiKey, kind: providerKind(provider) });
      if (isStale()) {
        return;
      }
      let suggestion;
      if (!provider.defaultModel) {
        if (provider.preset === 'gemini') result.textContent = t('options.testingSpeed');
        suggestion = await suggestModel({ preset: provider.preset, baseUrl, apiKey, models });
      }
      if (isStale()) {
        return;
      }
      if (login) {
        if (!item.isConnected) return;
        discardDetachedKey(provider);
        provider.browserLogin = true;
        getState().keys[id] = apiKey;
        item.querySelector('[data-field="key"]').value = apiKey;
        login.hidden = true;
      }
      if (planFor(baseUrl)) showBalances([item]);
      provider.models = models;
      if (Object.keys(details).length) {
        provider.modelDetails = details;
      } else {
        delete provider.modelDetails;
      }
      refreshModelPickers(id, models);
      let probed = false;
      if (suggestion?.model && !provider.defaultModel) {
        ({ model: provider.defaultModel, probed } = suggestion);
        item.querySelector('[data-field="defaultModel"]').value = provider.defaultModel;
        tasks.applyDefaultModel(id, provider.defaultModel);
      }
      tasks.render();
      result.classList.add('ok');
      result.textContent = probed
        ? t('options.testOkFast', { n: models.length, model: provider.defaultModel.replace(/^models\//, '') })
        : t(provider.defaultModel ? 'options.testOk' : 'options.testOkPick', { n: models.length });
      if (!provider.defaultModel) {
        item.querySelector('[data-field="defaultModel"]').focus();
      }
    } catch (error) {
      if (isStale()) {
        return;
      }
      result.classList.add('fail');
      result.textContent = login ? t('plan.failed') : providerErrorMessage(error, apiKey);
    } finally {
      if (login) login.disabled = false;
    }
    onChange();
  }

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) {
      return;
    }
    const item = button.closest('.provider');
    const id = item.dataset.id;

    if (button.dataset.action === 'edit') {
      if (!openEditors.delete(id)) {
        openEditors.add(id);
      }
      setDisclosure(button, item.querySelector('.provider-body'), openEditors.has(id));
    } else if (button.dataset.action === 'accounts') {
      if (!openEditors.delete(id)) {
        openEditors.add(id);
        accounts.load(item.querySelector('.provider-body'));
      }
      setDisclosure(button, item.querySelector('.provider-body'), openEditors.has(id), 'options.accounts');
    } else if (button.dataset.action === 'remove') {
      if (!confirm(t('options.removeConfirm', { name: labelOf(id) }))) {
        return;
      }
      getState().providers = getState().providers.filter((provider) => provider.id !== id);
      getState().chain = getState().chain.filter((step) => step.id !== id);
      delete getState().keys[id];
      openEditors.delete(id);
      renderProviders();
      tasks.render();
      onChange();
    } else if (button.dataset.action === 'test') {
      testProvider(id, item);
    }
  });

  root.addEventListener('input', (event) => {
    const field = event.target.dataset.field;
    const item = event.target.closest('.provider');
    if (!field || !item) {
      return;
    }
    const id = item.dataset.id;
    event.target.removeAttribute('aria-invalid');
    if (field === 'baseUrl' || field === 'key') {
      const provider = findProvider(id);
      testRuns.set(provider, (testRuns.get(provider) ?? 0) + 1);
      if (field === 'baseUrl') {
        item.querySelector('[data-field="key"]').value = editKeyDestination(provider, event.target.value.trim(), getState().keys, isSaved);
      } else {
        discardDetachedKey(provider);
      }
      item.querySelector('.result').className = 'result';
      item.querySelector('.result').textContent = '';
    }
    const login = item.querySelector('.plan-signin');
    if (login && (field === 'baseUrl' || field === 'key')) {
      login.hidden = planFor(item.querySelector('[data-field="baseUrl"]').value.trim())?.preset !== 'openrouter'
        || Boolean(item.querySelector('[data-field="key"]').value.trim());
    }
    if (field === 'enabled') {
      const body = item.querySelector('.accounts');
      if (body) event.target.checked = accounts.setEnabled(id, event.target.checked);
      getState().chain.find((step) => step.id === id).enabled = event.target.checked;
      if (body) accounts.load(body);
      tasks.render();
    } else if (field === 'key') {
      getState().keys[id] = cleanKey(event.target.value);
      clearBalance(item);
      showBalances([item]);
    } else {
      const provider = findProvider(id);
      provider[field] = event.target.value.trim();
      if (field === 'label') {
        item.querySelector('.provider-name strong').textContent = provider.label || id;
        tasks.render();
      } else if (field === 'baseUrl') {
        clearBalance(item);
        showBalances([item]);
        item.querySelector('.provider-name span').textContent = provider.baseUrl || t('options.noBaseUrl');
      } else if (field === 'defaultModel') {
        tasks.applyDefaultModel(id, provider.defaultModel);
      }
    }
    onChange();
  });

  root.addEventListener('change', (event) => {
    if (event.target.dataset.field === 'key' && event.target.closest('.provider')) {
      event.target.value = cleanKey(event.target.value);
    }
  });

  makeSortable(root, {
    itemSelector: '.provider',
    onMove: (from, to) => {
      const [step] = getState().chain.splice(from, 1);
      getState().chain.splice(to, 0, step);
      renderProviders();
      tasks.render();
      onChange();
    },
  });

  /**
   * Open a provider's editor and focus one of its fields, marked as needing a fix.
   * @param {string} id
   * @param {string} field
   */
  function showField (id, field) {
    const item = root.querySelector(`.provider[data-id="${CSS.escape(id)}"]`);
    if (!item) {
      return;
    }
    openEditors.add(id);
    setDisclosure(item.querySelector('[data-action="edit"]'), item.querySelector('.provider-body'), true);
    const input = item.querySelector(`[data-field="${field}"]`);
    input.setAttribute('aria-invalid', 'true');
    (input.matches('input, textarea') ? input : input.querySelector('input') ?? input).focus();
  }

  return { render: renderProviders, add: addProvider, showField, showBalances };
}
