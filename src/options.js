import './frame-shim.js';
import { createDropdown } from './dropdown.js';
import { applyI18n, currentLocale, initI18n, t, UI_LANGUAGES } from './i18n.js';
import { isMissingHost, syncCliModels } from './llm.js';
import { mountSkillManager } from './options-skills.js';
import { mountToolManager } from './options-tools.js';
import { mountWebhookManager } from './options-webhooks.js';
import { mountMcpManager } from './options-mcp.js';
import { isTrustedFrame, mountSectionNav, showPaneOf } from './options-nav.js';
import { mountAccounts } from './options-accounts.js';
import { mountProviderList, sendsKeyInClear } from './options-providers.js';
import { mountShortcutRow } from './options-shortcut.js';
import { mountTaskTable } from './options-tasks.js';
import { mountLessonList } from './options-lessons.js';
import { loadMcpHeaders, loadMcpServers, pruneApprovedTools, saveMcpHeaders, saveMcpServers } from './mcp-tools.js';
import { pruneMcpAuth } from './mcp-auth.js';
import { loadWebhookHeaders, loadWebhookTools, saveWebhookHeaders, saveWebhookTools } from './webhook-tools.js';
import { loadBrowserTools, saveBrowserTools } from './browser-tools.js';
import { isBuiltinProvider } from './builtin-ai.js';
import { installTooltips } from './tooltip.js';
import { hasAllSites, requestNative, requestOrigins, setAllSites } from './permissions.js';
import { mountRolePicker } from './options-roles.js';
import { hostsOverlay } from './platform.js';
import { describePreset, isNativeProvider, NATIVE_PROVIDERS, PROVIDER_PRESETS } from './providers.js';
import {
  DEFAULT_CHAIN,
  DEFAULT_SETTINGS,
  DEFAULT_TASK_MODELS,
  detectAnswerLanguage,
  LANGUAGE_OPTIONS,
  listTasks,
  loadCliModels,
  loadProviderKeys,
  loadSettings,
  saveProviderKeys,
  saveSettings,
} from './settings.js';
import { compactSkills, loadSkills, saveSkills } from './skills.js';

if (!isTrustedFrame()) {
  document.body.replaceChildren();
  throw new Error('Margin settings load only as a tab or inside Margin.');
}
await initI18n();
applyI18n();
mountSectionNav();

const form = document.getElementById('options');
const status = document.getElementById('status');
const providerRoot = document.getElementById('provider-list');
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
const modePicker = createDropdown({ options: [{ value: 'push', label: t('options.modePush') }, { value: 'overlay', label: t('options.modeOverlay') }], value: 'overlay', label: t('options.mode'), id: 'mode' });
document.getElementById('mode-slot').append(modePicker);
const browserPlacesSidebar = !hostsOverlay();
sidePicker.hidden = browserPlacesSidebar;
document.getElementById('mode-field').hidden = browserPlacesSidebar;
document.getElementById('privacy-link').href = t('options.privacyUrl');
document.getElementById('app-version').textContent = chrome.runtime.getManifest().version;
const sideHint = document.getElementById('side-hint');
sideHint.hidden = !browserPlacesSidebar;
sideHint.textContent = browserPlacesSidebar ? t('options.sideBrowserHint') : '';
const rolePicker = mountRolePicker(document.getElementById('role-slot'));
const taskList = document.getElementById('task-list');
const modelsStatus = document.getElementById('models-status');
const refreshModelsButton = document.getElementById('refresh-models');
const saveButton = form.querySelector('.save');
const toolManager = mountToolManager({ root: document.getElementById('tools'), onChange: () => changed() });
const webhookManager = mountWebhookManager({ root: document.getElementById('webhooks'), onChange: () => changed() });
const mcpManager = mountMcpManager({ root: document.getElementById('mcp'), onChange: () => changed() });
const skillManager = mountSkillManager({
  root: document.getElementById('skills'),
  getTasks: () => listTasks(state?.customTasks ?? []),
  onChange: () => {
    taskTable.updateUsage();
    changed();
  },
  onStatus: (text) => {
    status.textContent = text;
  },
});

let state;
let savedSnapshot = '';
let cliModels = await loadCliModels();
const taskTable = mountTaskTable({
  root: taskList,
  addButton: document.getElementById('add-task'),
  getState: () => state,
  getCliModels: () => cliModels,
  getSkillManager: () => skillManager,
  findProvider,
  labelOf,
  buildModelPicker,
  onChange: () => changed(),
});
const accountLists = mountAccounts({ getState: () => state, onChange: () => changed() });
const providerList = mountProviderList({ root: providerRoot, getState: () => state, findProvider, labelOf, buildModelPicker, accounts: accountLists, tasks: taskTable, onChange: () => changed(), isSaved: isSavedProvider });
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
    accountOrder: structuredClone(settings.accountOrder),
    accountsOff: structuredClone(settings.accountsOff),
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
  rolePicker.value = settings.roles;
  sidePicker.value = settings.sidebarSide;
  modePicker.value = settings.sidebarMode;
  skillManager.setSkills(skills);
  toolManager.setTools(tools);
  webhookManager.set(webhookTools, webhookHeaders);
  mcpManager.set(mcpServers, mcpHeaders);
  providerList.render();
  taskTable.render();
}

/**
 * Tell whether a provider's base URL and key are the saved ones.
 * @param {{ id: string, baseUrl: string }} provider
 * @param {string | undefined} key
 * @returns {boolean}
 */
function isSavedProvider ({ id, baseUrl }, key) {
  const saved = JSON.parse(savedSnapshot || '{}');

  return Boolean(key) && saved.keys?.[id] === key && Boolean(saved.settings?.providers.some((provider) => provider.id === id && provider.baseUrl === baseUrl));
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
      sidebarMode: modePicker.value,
      uiLanguage: uiLanguagePicker.value,
      language: languagePicker.value,
      role: rolePicker.value,
      providers: state.providers,
      providerChain: state.chain,
      accountOrder: state.accountOrder,
      accountsOff: state.accountsOff,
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
  const unsaved = t('options.unsaved');
  if (!saveButton.disabled && !status.textContent) {
    status.textContent = unsaved;
  } else if (saveButton.disabled && status.textContent === unsaved) {
    status.textContent = '';
  }
  status.classList.toggle('is-unsaved', status.textContent === unsaved);
}

/**
 * Mark the form as edited.
 */
function changed () {
  status.textContent = '';
  status.classList.remove('is-error');
  updateSaveState();
}

/**
 * Show why Save stopped, styled as an error.
 * @param {string} text
 */
function showProblem (text) {
  status.textContent = text;
  status.classList.add('is-error');
}

refreshModelsButton.addEventListener('click', async () => {
  await requestNative().catch(() => false);
  refreshModelsButton.disabled = true;
  modelsStatus.textContent = t('options.modelsLoading');
  try {
    const failed = await syncCliModels({ force: true });
    cliModels = await loadCliModels();
    taskTable.render();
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
    taskTable.render();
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
  if (!providerRoot.contains(event.target) && !taskList.contains(event.target) && !document.getElementById('skills').contains(event.target) && !document.getElementById('tools').contains(event.target)) {
    changed();
  }
});

document.getElementById('add-provider').addEventListener('click', () => providerList.add(presetPicker.value));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const savedTools = JSON.stringify(JSON.parse(savedSnapshot).browserTools);
  const toolsChanged = JSON.stringify(toolManager.getTools()) !== savedTools && toolManager.getTools().some((tool) => tool.enabled);
  const originAccess = requestOrigins([
    ...webhookManager.getTools().filter((tool) => tool.enabled && URL.canParse(tool.url)).map((tool) => tool.url),
    ...mcpManager.getServers().filter((server) => server.enabled && URL.canParse(server.url)).map((server) => server.url),
  ], toolsChanged ? ['nativeMessaging'] : []).catch(() => false);
  const enabledIds = new Set(state.chain.filter((step) => step.enabled).map((step) => step.id));
  const invalid = state.providers.find((provider) => enabledIds.has(provider.id) && !/^https?:\/\/\S+$/.test(provider.baseUrl));
  if (invalid) {
    showProblem(t('options.needBaseUrl', { name: invalid.label }));
    showPaneOf(providerRoot);
    providerList.showField(invalid.id, 'baseUrl');

    return;
  }
  const exposed = state.providers.find((provider) => enabledIds.has(provider.id) && sendsKeyInClear(provider.baseUrl, state.keys[provider.id]));
  if (exposed) {
    showProblem(t('options.needHttps', { name: exposed.label }));
    showPaneOf(providerRoot);
    providerList.showField(exposed.id, 'baseUrl');

    return;
  }
  const modelless = state.providers.find((provider) => enabledIds.has(provider.id) && !provider.defaultModel && !state.taskModels.chat?.[provider.id]?.model);
  if (modelless) {
    showProblem(t('options.needModel', { name: modelless.label }));
    showPaneOf(providerRoot);
    providerList.showField(modelless.id, 'defaultModel');

    return;
  }
  const unnamed = state.customTasks.find((task) => !task.label.trim());
  if (unnamed) {
    showProblem(t('options.needTaskName'));
    showPaneOf(taskList);
    taskList.querySelector(`[data-task-name="${unnamed.id}"]`)?.focus();

    return;
  }
  const skillProblem = skillManager.validate() || toolManager.validate() || webhookManager.validate() || mcpManager.validate();
  if (skillProblem) {
    showProblem(skillProblem);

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
  providerList.showBalances();
  status.classList.remove('is-error');
  status.textContent = t('options.saved');
  if (uiLanguageChanged) {
    window.parent.postMessage({ type: 'margin:ui-language' }, location.origin);
    location.reload();
  }
});

document.getElementById('reset').addEventListener('click', () => {
  const nativeDefaults = DEFAULT_CHAIN.map((step) => ({ ...step }));
  const apiSteps = state.chain.filter((step) => !isNativeProvider(step.id));
  state.chain = [...nativeDefaults, ...apiSteps];
  state.accountOrder = {};
  state.accountsOff = {};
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
  rolePicker.value = DEFAULT_SETTINGS.roles;
  sidePicker.value = DEFAULT_SETTINGS.sidebarSide;
  modePicker.value = DEFAULT_SETTINGS.sidebarMode;
  providerList.render();
  taskTable.render();
  updateSaveState();
  status.textContent = saveButton.disabled ? t('options.resetDefault') : t('options.resetPending');
});

fillForm(await loadSettings(), await loadProviderKeys(), await loadSkills(), await loadBrowserTools(), await loadWebhookTools(), await loadWebhookHeaders(), await loadMcpServers(), await loadMcpHeaders());
savedSnapshot = JSON.stringify(readForm());
updateSaveState();
providerList.showBalances();
showModelsFetched();
syncCliModels().catch(() => {});
installTooltips();
mountShortcutRow();
mountLessonList();
setUpMicPermission();
setUpAllSites();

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
