import { createDropdown } from './dropdown.js';
import { applyI18n, currentLocale, initI18n, t, UI_LANGUAGES } from './i18n.js';
import { isMissingHost, syncCliModels } from './llm.js';
import { mountSkillManager } from './options-skills.js';
import { mountToolManager } from './options-tools.js';
import { mountWebhookManager } from './options-webhooks.js';
import { mountMcpManager } from './options-mcp.js';
import { loadMcpHeaders, loadMcpServers, pruneApprovedTools, saveMcpHeaders, saveMcpServers } from './mcp-tools.js';
import { pruneMcpAuth } from './mcp-auth.js';
import { loadWebhookHeaders, loadWebhookTools, saveWebhookHeaders, saveWebhookTools } from './webhook-tools.js';
import { loadBrowserTools, saveBrowserTools } from './browser-tools.js';
import { buildDragHandle, makeSortable } from './sortable.js';
import { isBuiltinProvider } from './builtin-ai.js';
import { isMac, openShortcutSettings, readShortcut, suggestedShortcut } from './shortcut.js';
import { installTooltips } from './tooltip.js';
import { hasAllSites, requestNative, requestOrigin, requestOrigins, setAllSites } from './permissions.js';
import { DEFAULT_ROLE, ROLES } from './prompts.js';
import { describePreset, fetchModels, isNativeProvider, modelEfforts, NATIVE_PROVIDERS, PROVIDER_PRESETS, providerKind, resolveEffort } from './providers.js';
import {
  DEFAULT_CHAIN,
  DEFAULT_SETTINGS,
  DEFAULT_TASK_MODELS,
  detectAnswerLanguage,
  EFFORT_OPTIONS,
  effortLabel,
  LANGUAGE_OPTIONS,
  cliModelName,
  listTasks,
  loadCliModels,
  loadProviderKeys,
  loadSettings,
  saveProviderKeys,
  saveSettings,
} from './settings.js';
import { compactSkills, loadSkills, saveSkills } from './skills.js';

/**
 * Show the toggle shortcut, whether it ever fired, and how to set one when the browser left it empty.
 * @returns {Promise<void>}
 */
async function renderShortcut () {
  const { shortcut, usedAt } = await readShortcut();
  const key = document.getElementById('shortcut-key');
  key.textContent = shortcut || t('options.shortcutNone');
  key.classList.toggle('is-missing', !shortcut);
  document.getElementById('shortcut-status').textContent = !shortcut
    ? t('shortcut.missingBody', { key: suggestedShortcut() })
    : usedAt ? t('options.shortcutWorks', { date: new Date(usedAt).toLocaleString(currentLocale()) }) : t('shortcut.tryBody', { key: shortcut });
  document.getElementById('change-shortcut').textContent = t(shortcut ? 'shortcut.change' : 'shortcut.set');
  const steps = document.getElementById('shortcut-steps');
  steps.hidden = Boolean(shortcut);
  steps.replaceChildren(...['shortcut.step1', 'shortcut.step2', 'shortcut.step3'].map((step) => {
    const item = document.createElement('li');
    item.textContent = t(step, { example: isMac() ? '⌥⌘E' : 'Ctrl+Shift+E' });

    return item;
  }));
}

await initI18n();
applyI18n();

const form = document.getElementById('options');
const status = document.getElementById('status');
const providerList = document.getElementById('provider-list');
const presetPicker = createDropdown({
  options: PROVIDER_PRESETS.map((preset) => ({ value: preset.preset, label: describePreset(preset).label, hint: preset.baseUrl || t('options.typeBaseUrl') })),
  value: PROVIDER_PRESETS[0].preset,
  searchable: true,
  label: t('options.pickProvider'),
  emptyText: t('options.noProviderMatch'),
});
const autoOption = { value: '', label: `${t('options.uiLanguageAuto')} · ${detectAnswerLanguage()}` };
const languagePicker = createDropdown({ options: [autoOption, ...LANGUAGE_OPTIONS], value: '', label: t('options.answerLanguage'), id: 'language' });
const uiLanguagePicker = createDropdown({ options: [{ value: 'auto', label: t('options.uiLanguageAuto') }, ...UI_LANGUAGES], value: 'auto', label: t('options.uiLanguage'), id: 'ui-language' });
document.getElementById('ui-language-slot').append(uiLanguagePicker);
document.getElementById('provider-preset-slot').append(presetPicker);
document.getElementById('language-slot').append(languagePicker);
const sidePicker = createDropdown({ options: [{ value: 'right', label: t('options.sideRight') }, { value: 'left', label: t('options.sideLeft') }], value: 'right', label: t('options.side'), id: 'side' });
document.getElementById('side-slot').append(sidePicker);
const browserPlacesSidebar = !chrome.sidePanel;
sidePicker.hidden = browserPlacesSidebar;
document.getElementById('side-hint').textContent = t(browserPlacesSidebar ? 'options.sideBrowserHint' : 'options.sideHint');
const rolePicker = createDropdown({ options: ROLES.map((role) => ({ value: role.id, label: t(role.labelKey) })), value: DEFAULT_ROLE, label: t('options.role'), id: 'role' });
document.getElementById('role-slot').append(rolePicker);
const taskList = document.getElementById('task-list');
const modelsStatus = document.getElementById('models-status');
const refreshModelsButton = document.getElementById('refresh-models');
const saveButton = form.querySelector('.save');
const openEditors = new Set();
const toolManager = mountToolManager({ root: document.getElementById('tools'), onChange: () => changed() });
const webhookManager = mountWebhookManager({ root: document.getElementById('webhooks'), onChange: () => changed() });
const mcpManager = mountMcpManager({ root: document.getElementById('mcp'), onChange: () => changed() });
const skillManager = mountSkillManager({
  root: document.getElementById('skills'),
  getTasks: () => listTasks(state?.customTasks ?? []),
  onChange: () => {
    updateTaskUsage();
    changed();
  },
  onStatus: (text) => {
    status.textContent = text;
  },
});

let state;
let savedSnapshot = '';
let cliModels = await loadCliModels();
const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

/**
 * Build a searchable model picker for an API provider that also accepts a typed model id.
 * @param {string} providerId
 * @param {{ value: string, placeholder: string, dataset: Record<string, string>, label: string }} options
 * @returns {ReturnType<typeof createDropdown>}
 */
function buildModelPicker (providerId, { value, placeholder, dataset, label }) {
  return createDropdown({
    options: findProvider(providerId)?.models ?? [],
    value,
    placeholder,
    searchable: true,
    allowCustom: true,
    label,
    emptyText: t('options.modelsEmpty'),
    dataset: { ...dataset, modelsOf: providerId },
  });
}

/**
 * Find an API provider in the working state.
 * @param {string} id
 * @returns {{ id: string, preset: string, label: string, baseUrl: string, defaultModel: string, models: Array<string> } | undefined}
 */
function findProvider (id) {
  return state.providers.find((provider) => provider.id === id);
}

/**
 * Return the display label of any provider id.
 * @param {string} id
 * @returns {string}
 */
function labelOf (id) {
  if (isBuiltinProvider(id)) {
    return t('provider.builtin');
  }

  return NATIVE_PROVIDERS[id]?.label ?? findProvider(id)?.label ?? id;
}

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
    buildField('Base URL', buildInput({ field: 'baseUrl', value: provider.baseUrl, type: 'url', placeholder: 'https://…/v1' })),
    buildField(t('options.fieldKey'), buildInput({ field: 'key', value: state.keys[provider.id] ?? '', type: 'password', placeholder: preset?.local ? t('options.keyLocal') : t('options.keyPaste') })),
    buildField(t('options.fieldDefaultModel'), buildModelPicker(provider.id, { value: provider.defaultModel ?? '', placeholder: t('options.loadModels'), dataset: { field: 'defaultModel' }, label: t('options.defaultModelOf', { name: provider.label }) })),
    test,
  );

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
    body.append(hint);
  }

  return body;
}

/**
 * Render the ordered provider list from the working state.
 */
function renderProviders () {
  const items = state.chain.map((step, index) => {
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

    const buttons = [
      ...(provider ? [['edit', openEditors.has(step.id) ? t('options.collapse') : t('options.edit'), '', false], ['remove', t('options.remove'), '', false]] : []),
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
    }

    return item;
  });
  providerList.replaceChildren(...items);
}

/**
 * List the efforts a model accepts: a CLI model falls back to the common four, an API model to none.
 * @param {string} providerId
 * @param {string} model
 * @returns {Array<string>}
 */
function effortsFor (providerId, model) {
  if (!isNativeProvider(providerId)) {
    return modelEfforts(findProvider(providerId), model);
  }
  const efforts = cliModels[providerId]?.find((item) => item.id === model)?.efforts;

  return efforts?.length ? efforts : [...EFFORT_OPTIONS];
}

/**
 * Pick the supported effort closest to the wanted one, preferring the model's default.
 * @param {Array<string>} efforts
 * @param {string} wanted
 * @param {string} [fallback]
 * @returns {string}
 */
function nearestEffort (efforts, wanted, fallback) {
  if (efforts.includes(wanted)) {
    return wanted;
  }
  if (efforts.includes(fallback)) {
    return fallback;
  }
  const rank = (effort) => EFFORT_ORDER.indexOf(effort);

  return efforts.reduce((best, effort) => (Math.abs(rank(effort) - rank(wanted)) < Math.abs(rank(best) - rank(wanted)) ? effort : best), efforts[0]);
}

/**
 * Describe who runs a task: chat questions for the chat task, and the slash commands of the skills that pick it.
 * @param {string} taskId
 * @returns {string}
 */
function taskUsage (taskId) {
  const slashes = skillManager.getSkills().filter((skill) => skill.profile === taskId).map((skill) => `/${skill.slash}`);
  const parts = [...(taskId === 'chat' ? [t('options.taskChatUse')] : []), ...slashes];

  return parts.length ? t('options.taskUsedBy', { list: parts.join(', ') }) : t('options.taskUnused');
}

/**
 * Refresh the usage line of every task card after skills change.
 */
function updateTaskUsage () {
  for (const used of taskList.querySelectorAll('.task-used')) {
    used.textContent = taskUsage(used.closest('.task').dataset.task);
  }
}

/**
 * Build the head of a task card: its name, who uses it, and a remove button for custom tasks.
 * @param {{ id: string, label: string, builtin: boolean }} task
 * @returns {HTMLDivElement}
 */
function buildTaskHead (task) {
  const head = document.createElement('div');
  head.className = 'task-head';
  let name;
  if (task.builtin) {
    name = document.createElement('strong');
    name.textContent = task.label;
  } else {
    name = document.createElement('input');
    name.type = 'text';
    name.value = task.label;
    name.placeholder = t('options.newTask');
    name.dataset.taskName = task.id;
    name.setAttribute('aria-label', t('options.taskName'));
  }
  const used = document.createElement('span');
  used.className = 'task-used';
  used.textContent = taskUsage(task.id);
  head.append(name, used);
  if (!task.builtin) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ghost danger';
    remove.dataset.action = 'remove-task';
    remove.textContent = t('options.remove');
    head.append(remove);
  }

  return head;
}

const EFFORT_KNOB_PX = 22;
const EFFORT_DRAG_PX = 3;

/**
 * Move the knob and fill to a position between 0 and 1, and light the dots it has passed.
 * @param {HTMLInputElement} slider
 * @param {number} [position] defaults to the slider's own value
 */
function paintEffort (slider, position) {
  const max = Math.max(1, Number(slider.max));
  const fraction = position ?? Number(slider.value) / max;
  const track = slider.closest('.effort-track');
  track.style.setProperty('--p', String(fraction));
  track.querySelectorAll('.effort-dot').forEach((dot, index) => {
    dot.classList.toggle('is-on', index / max < fraction - 0.001);
    dot.classList.toggle('is-current', Math.abs(index / max - fraction) < 0.001);
  });
}

/**
 * Let the custom track drive the hidden range input: drag follows the pointer, release or click glides to the nearest step.
 * @param {HTMLElement} track
 * @param {HTMLInputElement} slider
 */
function bindEffortTrack (track, slider) {
  const max = () => Math.max(1, Number(slider.max));
  const fractionAt = (clientX) => {
    const box = track.getBoundingClientRect();

    return Math.min(1, Math.max(0, (clientX - box.left - EFFORT_KNOB_PX / 2) / (box.width - EFFORT_KNOB_PX)));
  };
  const commit = (step) => {
    if (Number(slider.value) !== step) {
      slider.value = String(step);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  let press = null;
  track.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    slider.focus({ preventScroll: true });
    track.setPointerCapture(event.pointerId);
    press = { x: event.clientX, dragging: false };
  });
  track.addEventListener('pointermove', (event) => {
    const fraction = fractionAt(event.clientX);
    const nearest = Math.round(fraction * max());
    track.querySelectorAll('.effort-dot').forEach((dot, index) => dot.classList.toggle('is-hover', !press && index === nearest));
    if (!press) {
      return;
    }
    if (!press.dragging && Math.abs(event.clientX - press.x) < EFFORT_DRAG_PX) {
      return;
    }
    press.dragging = true;
    track.classList.add('is-dragging');
    commit(nearest);
    paintEffort(slider, fraction);
  });
  const release = (event) => {
    if (!press) {
      return;
    }
    track.classList.remove('is-dragging');
    if (event.type === 'pointerup') {
      commit(Math.round(fractionAt(event.clientX) * max()));
    }
    press = null;
    paintEffort(slider);
  };
  track.addEventListener('pointerup', release);
  track.addEventListener('pointercancel', release);
  track.addEventListener('pointerleave', () => {
    track.querySelectorAll('.effort-dot.is-hover').forEach((dot) => dot.classList.remove('is-hover'));
  });
}

/**
 * Build the effort slider of a CLI provider, with one step dot per effort the model accepts.
 * @param {string} taskId
 * @param {string} providerId
 * @param {string} taskName
 * @returns {HTMLLabelElement}
 */
function buildEffortSlider (taskId, providerId, taskName) {
  const profile = state.taskModels[taskId][providerId] ?? {};
  const efforts = effortsFor(providerId, profile.model);
  const current = isNativeProvider(providerId) ? nearestEffort(efforts, profile.effort) : resolveEffort(efforts, profile.effort);
  const wrap = document.createElement('div');
  wrap.className = 'effort';
  const track = document.createElement('div');
  track.className = 'effort-track';
  track.style.setProperty('--steps', String(Math.max(1, efforts.length - 1)));
  const fill = document.createElement('span');
  fill.className = 'effort-fill';
  const steps = document.createElement('span');
  steps.className = 'effort-steps';
  steps.setAttribute('aria-hidden', 'true');
  steps.append(...efforts.map((_, index) => {
    const dot = document.createElement('span');
    dot.className = 'effort-dot';
    dot.style.setProperty('--i', String(index));

    return dot;
  }));
  const knob = document.createElement('span');
  knob.className = 'effort-knob';
  const slider = document.createElement('input');
  slider.className = 'effort-input';
  Object.assign(slider, { type: 'range', min: '0', max: String(efforts.length - 1), step: '1', value: String(efforts.indexOf(current)) });
  slider.setAttribute('aria-label', t('options.effortFor', { name: labelOf(providerId), task: taskName }));
  slider.setAttribute('aria-valuetext', effortLabel(current));
  slider.setAttribute('aria-description', t('bar.effortHint'));
  track.title = t('bar.effortHint');
  track.dataset.tipText = '';
  Object.assign(slider.dataset, { task: taskId, provider: providerId, key: 'effort', efforts: efforts.join(',') });
  const value = document.createElement('output');
  value.textContent = effortLabel(current);
  track.append(slider, fill, steps, knob);
  wrap.append(track, value);
  paintEffort(slider);
  bindEffortTrack(track, slider);

  return wrap;
}

/**
 * Build one provider line of a task card: the provider, its model and, for a CLI, the effort slider.
 * @param {{ id: string, label: string }} task
 * @param {string} providerId
 * @returns {HTMLDivElement}
 */
function buildRoute (task, providerId) {
  const taskName = task.label || t('options.newTask');
  const profile = state.taskModels[task.id][providerId] ?? { model: '' };
  const label = t('options.modelFor', { name: labelOf(providerId), task: taskName });
  const dataset = { task: task.id, provider: providerId, key: 'model' };
  const row = document.createElement('div');
  row.className = 'route';
  const name = document.createElement('span');
  name.className = 'route-provider';
  name.textContent = labelOf(providerId);
  if (isBuiltinProvider(providerId)) {
    const note = document.createElement('span');
    note.className = 'route-note';
    note.textContent = t('options.builtinRoute');
    row.classList.add('is-api');
    row.append(name, note);

    return row;
  }
  if (!isNativeProvider(providerId)) {
    row.append(name, buildModelPicker(providerId, { value: profile.model, placeholder: findProvider(providerId)?.defaultModel || t('options.pickModel'), dataset, label }));
    syncApiEffort(row, task.id, providerId);

    return row;
  }
  const models = cliModels[providerId] ?? [];
  const options = models.map((model) => {
    const name = cliModelName(providerId, model.id, cliModels);

    return { value: model.id, label: name.label, hint: name.version };
  });
  if (profile.model && !models.some((model) => model.id === profile.model)) {
    options.push({ value: profile.model, label: profile.model });
  }
  row.append(name, createDropdown({ options, value: profile.model, label, dataset }), buildEffortSlider(task.id, providerId, taskName));

  return row;
}

/**
 * Show the effort slider on an API route only while its model reports efforts.
 * @param {HTMLDivElement} row
 * @param {string} taskId
 * @param {string} providerId
 */
function syncApiEffort (row, taskId, providerId) {
  const hasEfforts = effortsFor(providerId, state.taskModels[taskId][providerId]?.model).length > 0;
  row.classList.toggle('is-api', !hasEfforts);
  row.querySelector('.effort')?.remove();
  if (hasEfforts) {
    const task = listTasks(state.customTasks).find((item) => item.id === taskId);
    row.append(buildEffortSlider(taskId, providerId, task?.label || t('options.newTask')));
  }
}

/**
 * Render one card per task, each listing the enabled providers in chain order.
 */
function renderTaskTable () {
  const enabled = state.chain.filter((step) => step.enabled).map((step) => step.id);
  taskList.replaceChildren(...listTasks(state.customTasks).map((task) => {
    const card = document.createElement('li');
    card.className = 'task';
    card.dataset.task = task.id;
    card.append(buildTaskHead(task), ...enabled.map((id) => buildRoute(task, id)));

    return card;
  }));
}

/**
 * Show when the CLI model lists were last fetched.
 */
function showModelsFetched () {
  modelsStatus.textContent = cliModels.fetchedAt
    ? t('options.modelsUpdated', { time: new Date(cliModels.fetchedAt).toLocaleString(currentLocale(), { dateStyle: 'short', timeStyle: 'short' }) })
    : t('options.modelsBuiltin');
}

/**
 * Load settings, keys and skills into the working state and render the whole form.
 * @param {Awaited<ReturnType<typeof loadSettings>>} settings
 * @param {Record<string, string>} keys
 * @param {Array<import('./skills.js').Skill>} skills
 * @param {Array<import('./browser-tools.js').BrowserTool>} tools
 * @param {Array<import('./webhook-tools.js').WebhookTool>} [webhookTools]
 * @param {Record<string, string>} [webhookHeaders]
 * @param {Array<import('./mcp-tools.js').McpServer>} [mcpServers]
 * @param {Record<string, string>} [mcpHeaders]
 */
function fillForm (settings, keys, skills, tools, webhookTools = [], webhookHeaders = {}, mcpServers = [], mcpHeaders = {}) {
  state = {
    providers: structuredClone(settings.providers),
    chain: structuredClone(settings.providerChain),
    keys: { ...keys },
    taskModels: structuredClone(settings.taskModels),
    customTasks: structuredClone(settings.customTasks),
  };
  document.getElementById('allowActions').checked = settings.allowActions;
  document.getElementById('pageTools').checked = settings.pageTools;
  document.getElementById('showTips').checked = !settings.toolTipsHidden;
  document.getElementById('closeOutside').checked = settings.closeOnOutsideClick;
  const choice = settings.languageChoice;
  languagePicker.setOptions([autoOption, ...(choice && !LANGUAGE_OPTIONS.includes(choice) ? [choice] : []), ...LANGUAGE_OPTIONS]);
  languagePicker.value = choice;
  uiLanguagePicker.value = settings.uiLanguage;
  rolePicker.value = settings.role;
  sidePicker.value = settings.sidebarSide;
  skillManager.setSkills(skills);
  toolManager.setTools(tools);
  webhookManager.set(webhookTools, webhookHeaders);
  mcpManager.set(mcpServers, mcpHeaders);
  renderProviders();
  renderTaskTable();
}

/**
 * Read the working state and plain controls into what gets saved.
 * @returns {{ settings: object, keys: Record<string, string>, skills: Array<object>, browserTools: Array<object> }}
 */
function readForm () {
  const ids = new Set([...Object.keys(NATIVE_PROVIDERS), ...state.providers.map((provider) => provider.id)]);
  const taskModels = Object.fromEntries(listTasks(state.customTasks).map((task) => [task.id, Object.fromEntries(
    Object.entries(state.taskModels[task.id]).filter(([id]) => ids.has(id)),
  )]));

  return {
    settings: {
      allowActions: document.getElementById('allowActions').checked,
      pageTools: document.getElementById('pageTools').checked,
      toolTipsHidden: !document.getElementById('showTips').checked,
      closeOnOutsideClick: document.getElementById('closeOutside').checked,
      sidebarSide: sidePicker.value,
      uiLanguage: uiLanguagePicker.value,
      language: languagePicker.value,
      role: rolePicker.value,
      providers: state.providers,
      providerChain: state.chain,
      taskModels,
      customTasks: state.customTasks.map((task) => ({ id: task.id, label: task.label.trim() })),
    },
    keys: Object.fromEntries(Object.entries(state.keys).filter(([id, key]) => ids.has(id) && key.trim())),
    skills: compactSkills(skillManager.getSkills()),
    browserTools: toolManager.getTools(),
    webhookTools: webhookManager.getTools(),
    webhookHeaders: webhookManager.getHeaders(),
    mcpServers: mcpManager.getServers(),
    mcpHeaders: mcpManager.getHeaders(),
  };
}

/**
 * Enable the save button only when the form differs from the saved settings.
 */
function updateSaveState () {
  saveButton.disabled = JSON.stringify(readForm()) === savedSnapshot;
}

/**
 * Mark the form as edited.
 */
function changed () {
  status.textContent = '';
  updateSaveState();
}

/**
 * Add an API provider from a preset and open its editor.
 * @param {string} presetId
 */
function addProvider (presetId) {
  const preset = PROVIDER_PRESETS.find((item) => item.preset === presetId);
  const id = `${preset.preset}-${Date.now().toString(36)}`;
  state.providers.push({ id, preset: preset.preset, label: describePreset(preset).label, baseUrl: preset.baseUrl, defaultModel: '', models: [] });
  state.chain.push({ id, enabled: true });
  for (const task of Object.keys(state.taskModels)) {
    state.taskModels[task][id] = { model: '' };
  }
  openEditors.add(id);
  renderProviders();
  renderTaskTable();
  providerList.querySelector(`[data-id="${id}"] [data-field="key"]`)?.focus();
  changed();
}

/**
 * Fetch the model list of an API provider and show the outcome.
 * @param {string} id
 * @param {HTMLElement} item
 * @returns {Promise<void>}
 */
async function testProvider (id, item) {
  const provider = findProvider(id);
  const access = requestOrigin(provider.baseUrl).catch(() => false);
  const result = item.querySelector('.result');
  result.className = 'result';
  result.textContent = t('options.testing');
  try {
    await access;
    const { ids: models, details } = await fetchModels({ baseUrl: provider.baseUrl, apiKey: state.keys[id] ?? '', kind: providerKind(provider) });
    provider.models = models;
    if (Object.keys(details).length) {
      provider.modelDetails = details;
    } else {
      delete provider.modelDetails;
    }
    refreshModelPickers(id, models);
    renderTaskTable();
    result.classList.add('ok');
    result.textContent = t(provider.defaultModel ? 'options.testOk' : 'options.testOkPick', { n: models.length });
    if (!provider.defaultModel) {
      item.querySelector('[data-field="defaultModel"]').focus();
    }
  } catch (error) {
    result.classList.add('fail');
    result.textContent = error.message;
  }
  changed();
}

providerList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) {
    return;
  }
  const item = button.closest('.provider');
  const id = item.dataset.id;
  const index = state.chain.findIndex((step) => step.id === id);

  if (button.dataset.action === 'edit') {
    if (!openEditors.delete(id)) {
      openEditors.add(id);
    }
    item.querySelector('.provider-body').hidden = !openEditors.has(id);
    button.textContent = openEditors.has(id) ? t('options.collapse') : t('options.edit');
  } else if (button.dataset.action === 'remove') {
    if (!confirm(t('options.removeConfirm', { name: labelOf(id) }))) {
      return;
    }
    state.providers = state.providers.filter((provider) => provider.id !== id);
    state.chain = state.chain.filter((step) => step.id !== id);
    delete state.keys[id];
    openEditors.delete(id);
    renderProviders();
    renderTaskTable();
    changed();
  } else if (button.dataset.action === 'test') {
    testProvider(id, item);
  }
});

providerList.addEventListener('input', (event) => {
  const field = event.target.dataset.field;
  const item = event.target.closest('.provider');
  if (!field || !item) {
    return;
  }
  const id = item.dataset.id;
  if (field === 'enabled') {
    state.chain.find((step) => step.id === id).enabled = event.target.checked;
    renderTaskTable();
  } else if (field === 'key') {
    state.keys[id] = event.target.value;
  } else {
    const provider = findProvider(id);
    provider[field] = event.target.value.trim();
    if (field === 'label') {
      item.querySelector('.provider-name strong').textContent = provider.label || id;
      renderTaskTable();
    } else if (field === 'baseUrl') {
      item.querySelector('.provider-name span').textContent = provider.baseUrl || t('options.noBaseUrl');
    } else if (field === 'defaultModel') {
      for (const input of taskList.querySelectorAll(`.dd[data-provider="${id}"][data-key="model"]`)) {
        input.placeholder = provider.defaultModel || t('options.pickModel');
        syncApiEffort(input.closest('.route'), input.dataset.task, id);
      }
    }
  }
  changed();
});

taskList.addEventListener('input', (event) => {
  const target = event.target;
  if (target.dataset.taskName) {
    state.customTasks.find((task) => task.id === target.dataset.taskName).label = target.value;
    skillManager.refresh();
    changed();

    return;
  }
  const { task, provider, key } = target.dataset;
  if (!task) {
    return;
  }
  if (key === 'effort') {
    const efforts = target.dataset.efforts.split(',');
    const effort = efforts[Number(target.value)];
    target.setAttribute('aria-valuetext', effortLabel(effort));
    target.closest('.effort').querySelector('output').textContent = effortLabel(effort);
    paintEffort(target);
    state.taskModels[task][provider] = { ...state.taskModels[task][provider], effort };
  } else {
    state.taskModels[task][provider] = { ...state.taskModels[task][provider], model: target.value.trim() };
  }
  changed();
});

taskList.addEventListener('change', (event) => {
  const { task, provider, key } = event.target.dataset;
  if (key !== 'model') {
    return;
  }
  if (!isNativeProvider(provider)) {
    syncApiEffort(event.target.closest('.route'), task, provider);
    changed();

    return;
  }
  const profile = state.taskModels[task][provider];
  const model = cliModels[provider]?.find((item) => item.id === profile.model);
  profile.effort = nearestEffort(effortsFor(provider, profile.model), profile.effort, model?.defaultEffort);
  const taskName = listTasks(state.customTasks).find((item) => item.id === task).label || t('options.newTask');
  event.target.closest('.route').querySelector('.effort').replaceWith(buildEffortSlider(task, provider, taskName));
  changed();
});

taskList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action="remove-task"]');
  if (!button) {
    return;
  }
  const id = button.closest('.task').dataset.task;
  const task = state.customTasks.find((item) => item.id === id);
  if (skillManager.getSkills().some((skill) => skill.profile === id) && !confirm(t('options.removeTaskConfirm', { name: task.label || t('options.newTask') }))) {
    return;
  }
  state.customTasks = state.customTasks.filter((item) => item.id !== id);
  delete state.taskModels[id];
  skillManager.retargetTask(id, 'chat');
  renderTaskTable();
  changed();
});

document.getElementById('add-task').addEventListener('click', () => {
  const id = `task-${Date.now().toString(36)}`;
  state.customTasks.push({ id, label: '' });
  state.taskModels[id] = structuredClone(state.taskModels.chat);
  renderTaskTable();
  skillManager.refresh();
  taskList.querySelector(`[data-task-name="${id}"]`).focus();
  changed();
});

refreshModelsButton.addEventListener('click', async () => {
  await requestNative().catch(() => false);
  refreshModelsButton.disabled = true;
  modelsStatus.textContent = t('options.modelsLoading');
  try {
    const failed = await syncCliModels({ force: true });
    cliModels = await loadCliModels();
    renderTaskTable();
    const names = Object.keys(failed).map((id) => labelOf(id));
    if (names.length) {
      modelsStatus.textContent = t('options.modelsFailed', { names: names.join(', ') });
    } else {
      showModelsFetched();
    }
  } catch (error) {
    modelsStatus.textContent = isMissingHost(error) ? t('options.modelsNoHost') : error.message;
  } finally {
    refreshModelsButton.disabled = false;
  }
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'local' && (changes.cliModels || changes.modelVersions) && !refreshModelsButton.disabled) {
    cliModels = await loadCliModels();
    renderTaskTable();
    showModelsFetched();
  }
});

/**
 * Mirror the every-site grant in its checkbox and change the grant straight away, apart from Save.
 */
async function setUpAllSites () {
  const box = document.getElementById('allSites');
  box.checked = await hasAllSites();
  box.addEventListener('input', (event) => event.stopPropagation());
  box.addEventListener('change', async () => {
    box.checked = await setAllSites(box.checked).catch(() => hasAllSites());
  });
}

form.addEventListener('input', (event) => {
  if (!providerList.contains(event.target) && !taskList.contains(event.target) && !document.getElementById('skills').contains(event.target) && !document.getElementById('tools').contains(event.target)) {
    changed();
  }
});

makeSortable(providerList, {
  itemSelector: '.provider',
  onMove: (from, to) => {
    const [step] = state.chain.splice(from, 1);
    state.chain.splice(to, 0, step);
    renderProviders();
    renderTaskTable();
    changed();
  },
});

document.getElementById('add-provider').addEventListener('click', () => addProvider(presetPicker.value));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const savedTools = JSON.stringify(JSON.parse(savedSnapshot).browserTools);
  const toolsChanged = JSON.stringify(toolManager.getTools()) !== savedTools && toolManager.getTools().some((tool) => tool.enabled);
  const originAccess = requestOrigins([
    ...webhookManager.getTools().filter((tool) => tool.enabled && URL.canParse(tool.url)).map((tool) => tool.url),
    ...mcpManager.getServers().filter((server) => server.enabled && URL.canParse(server.url)).map((server) => server.url),
  ], toolsChanged ? ['nativeMessaging'] : []).catch(() => false);
  const invalid = state.providers.find((provider) => !/^https?:\/\/\S+$/.test(provider.baseUrl));
  if (invalid) {
    status.textContent = t('options.needBaseUrl', { name: invalid.label });

    return;
  }
  const unnamed = state.customTasks.find((task) => !task.label.trim());
  if (unnamed) {
    status.textContent = t('options.needTaskName');
    taskList.querySelector(`[data-task-name="${unnamed.id}"]`)?.focus();

    return;
  }
  const skillProblem = skillManager.validate() || toolManager.validate() || webhookManager.validate() || mcpManager.validate();
  if (skillProblem) {
    status.textContent = skillProblem;

    return;
  }
  const { settings, keys } = readForm();
  const uiLanguageChanged = settings.uiLanguage !== JSON.parse(savedSnapshot).settings.uiLanguage;
  await saveSettings(settings);
  await saveProviderKeys(keys);
  await saveSkills(skillManager.getSkills());
  await saveBrowserTools(toolManager.getTools());
  await saveWebhookTools(webhookManager.getTools());
  await saveWebhookHeaders(webhookManager.getHeaders());
  await saveMcpServers(mcpManager.getServers());
  await saveMcpHeaders(mcpManager.getHeaders());
  await pruneApprovedTools(mcpManager.getServers().map((server) => server.id));
  await pruneMcpAuth(mcpManager.getServers().map((server) => server.id));
  await originAccess;
  savedSnapshot = JSON.stringify(readForm());
  updateSaveState();
  status.textContent = t('options.saved');
  if (uiLanguageChanged) {
    location.reload();
  }
});

document.getElementById('reset').addEventListener('click', () => {
  const nativeDefaults = DEFAULT_CHAIN.map((step) => ({ ...step }));
  const apiSteps = state.chain.filter((step) => !isNativeProvider(step.id));
  state.chain = [...nativeDefaults, ...apiSteps];
  for (const task of Object.keys(state.taskModels)) {
    state.taskModels[task] = {
      ...state.taskModels[task],
      ...structuredClone(DEFAULT_TASK_MODELS[task] ?? DEFAULT_TASK_MODELS.chat),
      ...Object.fromEntries(state.providers.map((provider) => [provider.id, { model: '' }])),
    };
  }
  document.getElementById('allowActions').checked = DEFAULT_SETTINGS.allowActions;
  document.getElementById('pageTools').checked = DEFAULT_SETTINGS.pageTools;
  document.getElementById('showTips').checked = !DEFAULT_SETTINGS.toolTipsHidden;
  document.getElementById('closeOutside').checked = DEFAULT_SETTINGS.closeOnOutsideClick;
  languagePicker.value = DEFAULT_SETTINGS.language;
  uiLanguagePicker.value = DEFAULT_SETTINGS.uiLanguage;
  rolePicker.value = DEFAULT_SETTINGS.role;
  sidePicker.value = DEFAULT_SETTINGS.sidebarSide;
  renderProviders();
  renderTaskTable();
  updateSaveState();
  status.textContent = saveButton.disabled ? t('options.resetDefault') : t('options.resetPending');
});

fillForm(await loadSettings(), await loadProviderKeys(), await loadSkills(), await loadBrowserTools(), await loadWebhookTools(), await loadWebhookHeaders(), await loadMcpServers(), await loadMcpHeaders());
savedSnapshot = JSON.stringify(readForm());
updateSaveState();
showModelsFetched();
syncCliModels().catch(() => {});
installTooltips();
renderShortcut();
setUpMicPermission();
setUpAllSites();
document.getElementById('change-shortcut').addEventListener('click', () => openShortcutSettings());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    renderShortcut();
  }
});

/**
 * Show the microphone request card when the panel sent the user here to grant it.
 */
function setUpMicPermission () {
  const card = document.getElementById('mic-permission');
  if (location.hash !== '#microphone') {
    return;
  }
  card.hidden = false;
  card.scrollIntoView({ block: 'start' });
  const status = document.getElementById('mic-status');
  document.getElementById('mic-allow').addEventListener('click', async () => {
    let granted = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      granted = true;
    } catch {
      granted = false;
    }
    status.hidden = false;
    status.textContent = t(granted ? 'voice.permissionGranted' : 'voice.permissionBlocked');
    status.classList.toggle('is-blocked', !granted);
  });
}
