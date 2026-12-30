import { preferredLanguages, t } from './i18n.js';
import { BUILTIN_ID, BUILTIN_MODEL, isBuiltinProvider } from './builtin-ai.js';
import { NATIVE_PROVIDERS } from './providers/catalog.js';
import { DEFAULT_ROLE, knownRoles } from './prompts.js';

export const TASKS = Object.freeze({
  summary: 'task.summary',
  requirements: 'taskGroup.requirements',
  design: 'task.design',
  chat: 'task.chat',
});

const TASK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * Strip what people paste around a key: spaces, quotes and a shell assignment such as export GEMINI_API_KEY=.
 * @param {string} value
 * @returns {string}
 */
export function cleanKey (value) {
  return value.trim().replace(/^(?:export\s+)?[A-Z_][A-Z0-9_]*\s*=\s*/, '').replace(/^(['"])(.*)\1$/, '$2').trim();
}

/**
 * Tell whether a value can name a task, built-in or custom.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isTaskId (value) {
  return typeof value === 'string' && TASK_ID.test(value);
}

/**
 * List the built-in tasks followed by the user's own.
 * @param {Array<{ id: string, label: string }>} [customTasks]
 * @returns {Array<{ id: string, label: string, builtin: boolean }>}
 */
export function listTasks (customTasks = []) {
  return [
    ...Object.keys(TASKS).map((id) => ({ id, label: t(TASKS[id]), builtin: true })),
    ...customTasks.map((task) => ({ id: task.id, label: task.label, builtin: false })),
  ];
}

/**
 * Return the translated label of a task.
 * @param {string} task
 * @param {Array<{ id: string, label: string }>} [customTasks]
 * @returns {string}
 */
export function taskLabel (task, customTasks = []) {
  return TASKS[task] ? t(TASKS[task]) : customTasks.find((item) => item.id === task)?.label || task;
}

export const MODEL_OPTIONS = Object.freeze({
  chatgpt: ['gpt-6-luna', 'gpt-5.6-terra', 'gpt-5.6-luna'],
  claude: ['haiku', 'sonnet', 'opus'],
});

export const LANGUAGE_OPTIONS = Object.freeze([
  'Bahasa Indonesia',
  'Deutsch',
  'English',
  'Español',
  'Français',
  'Português',
  'Tiếng Việt',
  'ไทย',
  '한국어',
  '日本語',
  '简体中文',
  '繁體中文',
]);

const BROWSER_LANGUAGES = Object.freeze([
  [/^zh-(tw|hk|mo|hant)/, '繁體中文'],
  [/^zh/, '简体中文'],
  [/^ja/, '日本語'],
  [/^ko/, '한국어'],
  [/^vi/, 'Tiếng Việt'],
  [/^th/, 'ไทย'],
  [/^(id|ms)/, 'Bahasa Indonesia'],
  [/^de/, 'Deutsch'],
  [/^es/, 'Español'],
  [/^fr/, 'Français'],
  [/^pt/, 'Português'],
]);

/**
 * Pick the answer language of the region, then of the browser, falling back to English.
 * @returns {string}
 */
export function detectAnswerLanguage () {
  for (const tag of preferredLanguages()) {
    if (tag.startsWith('en')) {
      return 'English';
    }
    const match = BROWSER_LANGUAGES.find(([pattern]) => pattern.test(tag));
    if (match) {
      return match[1];
    }
  }

  return 'English';
}

export const EFFORT_OPTIONS = Object.freeze(['low', 'medium', 'high', 'xhigh']);

const EFFORT_LABELS = Object.freeze({ minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max', ultra: 'Ultra' });

/**
 * Return the display name of a reasoning effort, such as xhigh as XHigh.
 * @param {string} effort
 * @returns {string}
 */
export function effortLabel (effort) {
  return EFFORT_LABELS[effort] ?? `${effort.charAt(0).toUpperCase()}${effort.slice(1)}`;
}

/**
 * Turn efforts into dropdown options that keep the raw value and show the display name.
 * @param {ReadonlyArray<string>} efforts
 * @returns {Array<{ value: string, label: string }>}
 */
export function effortOptions (efforts) {
  return efforts.map((effort) => ({ value: effort, label: effortLabel(effort) }));
}

export const DEFAULT_TASK_MODELS = Object.freeze({
  summary: { chatgpt: { model: 'gpt-6-luna', effort: 'low' }, claude: { model: 'sonnet', effort: 'low' } },
  requirements: { chatgpt: { model: 'gpt-6-luna', effort: 'low' }, claude: { model: 'sonnet', effort: 'medium' } },
  design: { chatgpt: { model: 'gpt-6-luna', effort: 'medium' }, claude: { model: 'sonnet', effort: 'low' } },
  chat: { chatgpt: { model: 'gpt-6-luna', effort: 'low' }, claude: { model: 'sonnet', effort: 'low' } },
});

export const DEFAULT_CHAIN = Object.freeze([
  { id: 'chatgpt', enabled: false },
  { id: 'claude', enabled: false },
]);

export const DEFAULT_SETTINGS = Object.freeze({
  allowActions: false,
  pageTools: false,
  uiLanguage: 'auto',
  language: '',
  roles: [DEFAULT_ROLE],
  taskModels: DEFAULT_TASK_MODELS,
  customTasks: [],
  toolTipsHidden: false,
  closeOnOutsideClick: false,
  sidebarSide: 'right',
  sidebarMode: 'overlay',
  theme: 'system',
  providers: [],
  providerChain: DEFAULT_CHAIN,
  accountOrder: {},
  accountsOff: {},
  accountSelection: {},
});

/**
 * Turn the legacy auto/chatgpt/claude mode into an ordered provider chain.
 * @param {string | undefined} providerMode
 * @returns {Array<{ id: string, enabled: boolean }>}
 */
function chainFromMode (providerMode) {
  if (providerMode === 'chatgpt') {
    return [{ id: 'chatgpt', enabled: true }, { id: 'claude', enabled: false }];
  }
  if (providerMode === 'claude') {
    return [{ id: 'claude', enabled: true }, { id: 'chatgpt', enabled: false }];
  }

  return DEFAULT_CHAIN.map(({ id }) => ({ id, enabled: true }));
}

/**
 * Keep every known provider in the chain exactly once, appending new ones disabled.
 * @param {Array<{ id: string, enabled: boolean }>} chain
 * @param {Array<{ id: string }>} providers
 * @returns {Array<{ id: string, enabled: boolean }>}
 */
function normalizeChain (chain, providers) {
  const known = new Set([...Object.keys(NATIVE_PROVIDERS), ...providers.map((provider) => provider.id), ...(chain.some((step) => step.id === BUILTIN_ID) ? [BUILTIN_ID] : [])]);
  const seen = new Set();
  const kept = chain.filter((step) => known.has(step.id) && !seen.has(step.id) && seen.add(step.id));
  const missing = [...known].filter((id) => !seen.has(id)).map((id) => ({ id, enabled: false }));

  return [...kept, ...missing];
}

const SETTINGS_KEYS = Object.freeze([...Object.keys(DEFAULT_SETTINGS), 'role', 'providerMode', 'firstAnswerAt', 'modelOverride']);

/**
 * Load settings from local extension storage, filling defaults per task and provider.
 * @returns {Promise<typeof DEFAULT_SETTINGS>}
 */
export async function loadSettings () {
  return settingsFrom(await chrome.storage.local.get(SETTINGS_KEYS));
}

/**
 * Load settings and API keys in one read, so both come from the same save.
 * @returns {Promise<{ settings: typeof DEFAULT_SETTINGS, providerKeys: Record<string, string> }>}
 */
export async function loadSettingsAndKeys () {
  const { providerKeys, ...stored } = await chrome.storage.local.get([...SETTINGS_KEYS, 'providerKeys']);

  return { settings: settingsFrom(stored), providerKeys: providerKeys ?? {} };
}

/**
 * Fill the defaults of stored settings per task and provider.
 * @param {Record<string, any>} stored
 * @returns {typeof DEFAULT_SETTINGS}
 */
function settingsFrom (stored) {
  const providers = stored.providers ?? [];
  const customTasks = (stored.customTasks ?? []).filter((task) => isTaskId(task?.id) && !TASKS[task.id])
    .map((task) => ({ id: task.id, label: String(task.label ?? '') }));
  const taskModels = Object.fromEntries([...Object.keys(TASKS), ...customTasks.map((task) => task.id)].map((task) => [task, {
    chatgpt: { ...(DEFAULT_TASK_MODELS[task] ?? DEFAULT_TASK_MODELS.chat).chatgpt, ...stored.taskModels?.[task]?.chatgpt },
    claude: { ...(DEFAULT_TASK_MODELS[task] ?? DEFAULT_TASK_MODELS.chat).claude, ...stored.taskModels?.[task]?.claude },
    ...Object.fromEntries(providers.map((provider) => [provider.id, {
      model: stored.taskModels?.[task]?.[provider.id]?.model ?? '',
      effort: stored.taskModels?.[task]?.[provider.id]?.effort ?? (DEFAULT_TASK_MODELS[task] ?? DEFAULT_TASK_MODELS.chat).claude.effort,
    }])),
  }]));
  const legacy = stored.providerMode || stored.firstAnswerAt || stored.modelOverride;
  const providerChain = normalizeChain(stored.providerChain ?? (legacy ? chainFromMode(stored.providerMode) : DEFAULT_CHAIN), providers);

  return {
    allowActions: stored.allowActions ?? DEFAULT_SETTINGS.allowActions,
    pageTools: stored.pageTools ?? DEFAULT_SETTINGS.pageTools,
    uiLanguage: stored.uiLanguage ?? DEFAULT_SETTINGS.uiLanguage,
    language: stored.language || detectAnswerLanguage(),
    languageChoice: stored.language ?? '',
    roles: knownRoles(stored.role),
    taskModels,
    customTasks,
    toolTipsHidden: Boolean(stored.toolTipsHidden),
    closeOnOutsideClick: Boolean(stored.closeOnOutsideClick),
    sidebarSide: stored.sidebarSide === 'left' ? 'left' : 'right',
    theme: ['dark', 'light'].includes(stored.theme) ? stored.theme : 'system',
    sidebarMode: stored.sidebarMode === 'push' ? 'push' : 'overlay',
    providers,
    providerChain,
    accountOrder: keyLists(stored.accountOrder),
    accountsOff: keyLists(stored.accountsOff),
    accountSelection: Object.fromEntries(Object.entries(keyLists(stored.accountSelection)).filter(([id]) => Array.isArray(stored.accountSelection?.[id]))),
  };
}

/**
 * Read a stored account key list per CLI provider, dropping anything that is not a key.
 * @param {unknown} stored
 * @returns {Record<string, Array<string>>}
 */
function keyLists (stored) {
  return Object.fromEntries(Object.keys(NATIVE_PROVIDERS).map((id) => [id, (Array.isArray(stored?.[id]) ? stored[id] : []).filter((key) => typeof key === 'string')]));
}

/**
 * Persist settings to local extension storage, dropping the legacy provider mode.
 * @param {Partial<typeof DEFAULT_SETTINGS>} settings
 * @returns {Promise<void>}
 */
export async function saveSettings (settings) {
  await chrome.storage.local.set(settings);
  await chrome.storage.local.remove('providerMode');
}

/**
 * Load API keys, kept apart from settings so exports and logs never carry them.
 * @returns {Promise<Record<string, string>>}
 */
export async function loadProviderKeys () {
  const { providerKeys } = await chrome.storage.local.get('providerKeys');

  return providerKeys ?? {};
}

/**
 * Return the display name of a provider id.
 * @param {typeof DEFAULT_SETTINGS} settings
 * @param {string} providerId
 * @returns {string}
 */
export function providerLabel (settings, providerId) {
  if (isBuiltinProvider(providerId)) {
    return t('provider.builtin');
  }

  return NATIVE_PROVIDERS[providerId]?.label ?? settings.providers.find((provider) => provider.id === providerId)?.label ?? providerId;
}

/**
 * Build the ordered provider chain for a task, using each API provider's default model when the task names none.
 * A model picked in the chat bar goes first and replaces that provider's own step; the rest stay as fallbacks.
 * @param {typeof DEFAULT_SETTINGS} settings
 * @param {string} task
 * @param {{ provider: string, model: string, effort?: string } | null} [override]
 * @returns {Array<{ provider: string, model: string, effort?: string }>}
 */
export function buildChain (settings, task, override = null) {
  const profile = settings.taskModels[task] ?? settings.taskModels.chat;
  const defaultModel = (id) => settings.providers.find((provider) => provider.id === id)?.defaultModel ?? '';
  const chain = settings.providerChain
    .filter((step) => step.enabled)
    .map((step) => ({ provider: step.id, ...profile[step.id], model: isBuiltinProvider(step.id) ? BUILTIN_MODEL : profile[step.id]?.model || defaultModel(step.id) }))
    .filter((step) => step.model);
  const known = settings.providerChain.some((step) => step.enabled && step.id === override?.provider);

  return known && override.model ? [override, ...chain.filter((step) => step.provider !== override.provider)] : chain;
}

/**
 * Load the CLI model lists fetched from the native host, and the versions Claude reported for each alias.
 * @returns {Promise<{ chatgpt: Array<object>, claude: Array<object>, versions: Record<string, string>, fetchedAt: number | null }>}
 */
export async function loadCliModels () {
  const { cliModels, modelVersions } = await chrome.storage.local.get(['cliModels', 'modelVersions']);

  return {
    chatgpt: cliModels?.chatgpt ?? MODEL_OPTIONS.chatgpt.map((id) => ({ id, displayName: id, efforts: EFFORT_OPTIONS })),
    claude: cliModels?.claude ?? MODEL_OPTIONS.claude.map((id) => ({ id, displayName: id, efforts: EFFORT_OPTIONS })),
    versions: modelVersions ?? {},
    fetchedAt: cliModels?.fetchedAt ?? null,
  };
}

/**
 * Turn a full Claude model id into a readable name, such as claude-sonnet-5-5 into Sonnet 5.5.
 * @param {string} version
 * @returns {string}
 */
function readableVersion (version) {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(version);

  return match ? `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ''}` : version;
}

/**
 * Turn a CLI model id or display name into title case, such as gpt-6-luna or GPT-6-Luna into GPT-6 Luna.
 * @param {string} name
 * @returns {string}
 */
function readableName (name) {
  return name.replace(/^gpt/i, 'GPT').replace(/(^|-)([a-z])/g, (_, dash, letter) => `${dash ? ' ' : ''}${letter.toUpperCase()}`).replace(/-(?=[A-Za-z])/g, ' ');
}

/**
 * Name a CLI model for display, with the exact version when one is known.
 * @param {string} provider
 * @param {string} modelId
 * @param {Awaited<ReturnType<typeof loadCliModels>>} cliModels
 * @returns {{ label: string, version: string }}
 */
export function cliModelName (provider, modelId, cliModels) {
  const version = cliModels.versions[`${provider}:${modelId}`];
  if (version) {
    return { label: readableVersion(version), version };
  }
  const model = cliModels[provider]?.find((item) => item.id === modelId);

  return { label: readableName(model?.displayName || modelId), version: provider === 'chatgpt' ? modelId : '' };
}

/**
 * Store freshly fetched CLI model lists, keeping the previous list of a CLI that returned none.
 * @param {{ chatgpt?: Array<object>, claude?: Array<object> }} lists
 * @returns {Promise<void>}
 */
export async function saveCliModels (lists) {
  const { cliModels = {} } = await chrome.storage.local.get('cliModels');
  await chrome.storage.local.set({
    cliModels: {
      chatgpt: lists.chatgpt?.length ? lists.chatgpt : cliModels.chatgpt,
      claude: lists.claude?.length ? lists.claude : cliModels.claude,
      fetchedAt: Date.now(),
    },
  });
}

/**
 * Remember the full version a CLI alias resolved to, such as sonnet to claude-sonnet-5-5.
 * @param {string} provider
 * @param {string} model
 * @param {string} version
 * @returns {Promise<void>}
 */
export async function rememberModelVersion (provider, model, version) {
  const { modelVersions = {} } = await chrome.storage.local.get('modelVersions');
  if (modelVersions[`${provider}:${model}`] !== version) {
    await chrome.storage.local.set({ modelVersions: { ...modelVersions, [`${provider}:${model}`]: version } });
  }
}

/**
 * Load the model the user picked in the chat bar, or null for automatic.
 * @returns {Promise<{ provider: string, model: string, effort?: string } | null>}
 */
export async function loadModelOverride () {
  const { modelOverride } = await chrome.storage.local.get('modelOverride');

  return modelOverride ?? null;
}

/**
 * Persist the model picked in the chat bar; null goes back to automatic.
 * @param {{ provider: string, model: string, effort?: string } | null} override
 * @returns {Promise<void>}
 */
export async function saveModelOverride (override) {
  if (override) {
    await chrome.storage.local.set({ modelOverride: override });
  } else {
    await chrome.storage.local.remove('modelOverride');
  }
}
