import { loadSkills, skillLabel } from './skills.js';
import { resetThread } from './panel-history.js';
import { acquireConversation } from './panel-claim.js';
import { appendMessage, appendStatus } from './panel-messages.js';
import { attachUserActions } from './panel-user-actions.js';
import { renderContext, showMessageContext } from './panel-composer.js';
import { currentLocale, t } from './i18n.js';
import { beginRequest, cancelPendingSubmits, endRequest, rememberConversation, runExclusive, setPageChip } from './panel-session.js';
import { gatherMaterial } from './page-context.js';
import { queryPageTab } from './source-tab.js';
import { errorDetail, permissionAction, showError } from './panel-errors.js';
import { describeError } from './llm.js';
import { createConversation } from './history-store.js';
import { contextText, imageBlocks, itemSummary } from './context-items.js';
import { describeActiveTab, wrapPageContent } from './prompts.js';
import { readActiveTab, runTurn } from './panel-turn.js';
import { loadPins, noteRecent, renderPresets } from './panel-presets.js';
import { composer, faviconFor, itemsOfMessage, moreChip, PAGE_CHIP_ID, POINTER_ICON, SETTINGS_ICON, TOOL_ICON, toolsChip, toolsPop, usageLabel } from './panel-dom.js';
import { buildChain, cliModelName, EFFORT_OPTIONS, effortOptions, loadCliModels, loadModelOverride, loadSettings, providerLabel } from './settings.js';
import { buildChip } from './attachments.js';
import { isNativeProvider, modelEfforts, resolveEffort } from './providers.js';
import { loadBrowserTools } from './browser-tools.js';
import { findEnabledWebhookProblem, loadWebhookTools, saveWebhookTools } from './webhook-tools.js';
import { loadMcpServers } from './mcp-tools.js';
import { BUILTIN_MODEL, isBuiltinProvider } from './builtin-ai.js';
import { state } from './panel-state.js';

/**
 * Read the active tab for a skill and start a fresh conversation about it.
 * @param {import('./skills.js').Skill} skill
 * @param {string} note
 * @returns {Promise<void>}
 */
export async function runSkill (skill, note = '', items = []) {
  const label = skillLabel(skill);
  const shownText = note ? `${label}\n${note}` : label;
  noteRecent(skill.id);
  cancelPendingSubmits();
  resetThread();
  const questionElement = appendMessage('user', shownText);
  showMessageContext(questionElement, items);
  const status = appendStatus(t('chat.reading'));
  const controller = beginRequest();

  let material;
  try {
    material = await gatherMaterial(skill.needs);
  } catch (error) {
    status.remove();
    if (!controller.signal.aborted && questionElement.isConnected) {
      showError(describeError(error), { detail: error?.siteAccess || error?.allSites ? t('permission.otherRoutes') : errorDetail(error), action: permissionAction(error), retry: () => runExclusive(() => runSkill(skill, note, items)) });
    }
    endRequest(controller);

    return;
  }
  if (controller.signal.aborted) {
    status.remove();
    if (questionElement.isConnected) {
      appendMessage('meta', t(controller.signal.reason?.steer ? 'chat.steered' : 'chat.stopped'));
    }
    endRequest(controller);

    return;
  }

  const sourceLine = `${material.title} · ${t('chat.source')}: ${material.source}${material.truncated ? ` · ${t('chat.truncated')}` : ''}`;
  status.replaceChildren(sourceLine);
  setPageChip(material.title, material.url);

  state.conversation = createConversation({ title: material.title, url: material.url, preset: label });
  rememberConversation(state.conversation.id);
  if (!await acquireConversation(state.conversation, { created: true })) {
    status.remove();
    endRequest(controller);

    return;
  }
  state.conversation.messages.push({ id: crypto.randomUUID(), role: 'user', text: shownText, sentAt: Date.now(), preset: skill.id, context: items.map(itemSummary), contextText: contextText(items) }, { id: crypto.randomUUID(), role: 'meta', text: sourceLine });
  itemsOfMessage.set(state.conversation.messages.at(-2), items);
  attachUserActions(questionElement, state.conversation.messages.at(-2));

  const tabLine = describeActiveTab({ title: material.title, url: material.url });
  const request = note ? `${skill.instruction}\n\nExtra request from the user: ${note}` : skill.instruction;
  const textBlock = { type: 'text', text: [`${tabLine}\n${wrapPageContent(material)}`, contextText(items), request].filter(Boolean).join('\n\n') };
  const content = [
    ...(material.screenshotBase64 ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: material.screenshotBase64 } }] : []),
    ...imageBlocks(items),
    textBlock,
  ];

  await runTurn(content, { profile: skill.profile, useBrowserTools: false, readAttachments: skill.needs !== 'design', task: skill.id });
}

/**
 * Reload skills from storage and refresh the buttons.
 * @returns {Promise<void>}
 */
export async function refreshSkills () {
  [state.skills, { roles: state.roles }, state.skillPins] = await Promise.all([loadSkills(), loadSettings(), loadPins()]);
  renderPresets();
}

/**
 * Write a token count compactly, such as 1.2k.
 * @param {number} count
 * @returns {string}
 */
export function compactCount (count) {
  return count >= 1000 ? `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}k` : String(count);
}

/**
 * Build the chip for the page the first message will carry, or its excluded form; none once the page was sent.
 * @returns {HTMLElement | null}
 */
export function buildPageChip () {
  if (!state.pageTab || state.activeRequest || state.conversation?.messages.some((message) => message.role === 'assistant')) {
    return null;
  }
  if (!state.pageExcluded) {
    return buildChip({ id: PAGE_CHIP_ID, kind: 'page', name: state.pageTab.title || state.pageTab.url, url: state.pageTab.url, icon: state.pageTab.icon }, { removable: true });
  }
  const chip = buildChip({ id: PAGE_CHIP_ID, kind: 'page', name: t('context.pageOff') });
  chip.classList.add('is-off');
  const include = document.createElement('button');
  include.type = 'button';
  include.className = 'context-include';
  include.textContent = t('context.pageOn');
  chip.append(include);

  return chip;
}

/**
 * Read the active tab again so the page chip names the page the next message would carry.
 * @returns {Promise<void>}
 */
export async function refreshPageTab () {
  const tab = await readActiveTab();
  const active = tab ? await queryPageTab() : undefined;
  state.pageTab = tab ? { ...tab, icon: faviconFor(active?.url, active?.favIconUrl) } : null;
  renderContext();
  renderPresets();
}

/**
 * Show the tokens of the last reply and of the whole conversation.
 */
export function renderUsage () {
  const replies = (state.conversation?.messages ?? []).filter((message) => message.usage);
  const last = replies.at(-1)?.usage;
  if (!last) {
    usageLabel.textContent = '';
    usageLabel.title = '';
    paintBarExpanded();

    return;
  }
  const total = replies.reduce((sum, message) => sum + message.usage.input + message.usage.output, 0);
  usageLabel.textContent = `↑${compactCount(last.input)} ↓${compactCount(last.output)}`;
  usageLabel.title = t('bar.usage', { input: last.input.toLocaleString(currentLocale()), output: last.output.toLocaleString(currentLocale()), total: total.toLocaleString(currentLocale()) });
  paintBarExpanded();
}

/**
 * Keep an effort the CLI model accepts, else use the model's default or its first effort.
 * @param {{ efforts?: Array<string>, defaultEffort?: string } | undefined} model
 * @param {string} wanted
 * @returns {string}
 */
export function supportedEffort (model, wanted) {
  if (!model?.efforts?.length || model.efforts.includes(wanted)) {
    return wanted;
  }

  return model.efforts.includes(model.defaultEffort) ? model.defaultEffort : model.efforts[0];
}

/**
 * List the efforts the model picked in the chat bar accepts; a CLI model falls back to the common four.
 * @param {{ provider: string, model: string }} override
 * @param {Awaited<ReturnType<typeof loadSettings>>} settings
 * @param {Awaited<ReturnType<typeof loadCliModels>>} cliModels
 * @returns {Array<string>}
 */
export function overrideEfforts (override, settings, cliModels) {
  if (isNativeProvider(override.provider)) {
    const efforts = cliModels[override.provider].find((model) => model.id === override.model)?.efforts;

    return efforts?.length ? efforts : [...EFFORT_OPTIONS];
  }

  return modelEfforts(settings.providers.find((provider) => provider.id === override.provider), override.model);
}

/**
 * Tell whether the chat bar shows effort, tools and usage, remembering the first answer.
 * People who already enabled a tool or picked a model start open; new people start with the short bar.
 * @param {Array<{ enabled: boolean }>} tools
 * @param {unknown} override
 * @returns {Promise<boolean>}
 */
export async function loadBarExpanded (tools, override) {
  const { barExpanded } = await chrome.storage.local.get('barExpanded');
  if (typeof barExpanded === 'boolean') {
    return barExpanded;
  }
  const expanded = Boolean(override) || tools.some((tool) => tool.enabled);
  await chrome.storage.local.set({ barExpanded: expanded });

  return expanded;
}

/**
 * Show or hide the extra chat bar controls behind the More button, which only appears once two or more controls would hide.
 * @param {boolean} [expanded]
 */
export function paintBarExpanded (expanded = state.barExpanded) {
  state.barExpanded = expanded;
  const extras = [!state.effortPicker.hidden, true, Boolean(usageLabel.textContent)].filter(Boolean).length;
  moreChip.hidden = extras < 2;
  composer.classList.toggle('is-compact', !moreChip.hidden && !expanded);
  moreChip.setAttribute('aria-expanded', String(expanded));
  moreChip.title = t(expanded ? 'bar.less' : 'bar.more');
  moreChip.setAttribute('aria-label', moreChip.title);
}

/**
 * Fill the chat bar: model and effort pickers, skill count and browser tools.
 * @returns {Promise<void>}
 */
export async function refreshBar () {
  const [settings, tools, webhooks, mcpServers, pinned, cliModels] = await Promise.all([loadSettings(), loadBrowserTools(), loadWebhookTools(), loadMcpServers(), loadModelOverride(), loadCliModels()]);
  const override = settings.providerChain.some((step) => step.enabled && step.id === pinned?.provider) ? pinned : null;
  paintBarExpanded(await loadBarExpanded(tools, override));
  state.modelOverride = override;
  const automatic = buildChain(settings, 'chat')[0];
  const options = [{ value: 'auto', label: t('bar.auto'), hint: automatic ? (isBuiltinProvider(automatic.provider) ? t('provider.builtin') : `${providerLabel(settings, automatic.provider)} · ${isNativeProvider(automatic.provider) ? cliModelName(automatic.provider, automatic.model, cliModels).label : automatic.model}`) : t('bar.noModel') }];
  for (const step of settings.providerChain.filter((item) => item.enabled)) {
    const provider = settings.providers.find((item) => item.id === step.id);
    if (isBuiltinProvider(step.id)) {
      options.push({ value: `${step.id}|${BUILTIN_MODEL}`, label: t('provider.builtin'), hint: t('bar.builtinHint') });
      continue;
    }
    if (isNativeProvider(step.id)) {
      options.push(...cliModels[step.id].map((model) => {
        const name = cliModelName(step.id, model.id, cliModels);

        return { value: `${step.id}|${model.id}`, label: name.label, hint: [providerLabel(settings, step.id), name.version].filter(Boolean).join(' · ') };
      }));
      continue;
    }
    const models = [...new Set([provider?.defaultModel, ...Object.values(settings.taskModels).map((profile) => profile[step.id]?.model), ...(provider?.models ?? [])].filter(Boolean))];
    options.push(...models.map((model) => ({ value: `${step.id}|${model}`, label: model, hint: providerLabel(settings, step.id) })));
  }
  state.modelPicker.setOptions(options);
  state.modelPicker.value = override ? `${override.provider}|${override.model}` : 'auto';
  const efforts = override ? overrideEfforts(override, settings, cliModels) : [];
  state.effortPicker.hidden = efforts.length === 0;
  if (efforts.length) {
    state.effortPicker.setOptions(effortOptions(efforts));
    state.effortPicker.value = isNativeProvider(override.provider) ? override.effort ?? 'low' : resolveEffort(efforts, override.effort);
  }
  const enabledNames = [...tools.filter((tool) => tool.enabled).map((tool) => tool.label || tool.name), ...webhooks.filter((hook) => hook.enabled).map((hook) => hook.name), ...mcpServers.filter((server) => server.enabled).map((server) => server.name)];
  toolsChip.textContent = enabledNames.length > 1 ? String(enabledNames.length) : enabledNames[0] ?? t('bar.noTools');
  toolsChip.title = enabledNames.length ? enabledNames.join(', ') : t('bar.noToolsTitle');
  toolsChip.classList.toggle('is-off', enabledNames.length === 0);
  renderToolsPop(tools, webhooks, mcpServers, settings.allowActions);
  paintBarExpanded();
}

/**
 * Render the browser tool, webhook tool and MCP server switches in the tools popover.
 * @param {Array<import('./browser-tools.js').BrowserTool>} tools
 * @param {Array<import('./webhook-tools.js').WebhookTool>} webhooks
 * @param {Array<import('./mcp-tools.js').McpServer>} mcpServers
 * @param {boolean} allowActions
 */
export function renderToolsPop (tools, webhooks, mcpServers, allowActions) {
  const switchRow = (icon, label, checked, data) => {
    const row = document.createElement('label');
    row.className = 'tools-row';
    row.innerHTML = `${icon}<span class="tools-label"></span><input type="checkbox" role="switch" class="tools-switch">`;
    row.querySelector('.tools-label').textContent = label;
    const input = row.querySelector('input');
    input.checked = checked;
    Object.assign(input.dataset, data);

    return row;
  };
  const title = document.createElement('div');
  title.className = 'tools-title';
  title.textContent = t('bar.toolsTitle');
  const rows = tools.map((tool) => switchRow(TOOL_ICON, tool.label || tool.name, tool.enabled, { toolId: tool.id }));
  const empty = document.createElement('p');
  empty.className = 'tools-empty';
  empty.textContent = t('bar.noToolsHint');
  const divider = () => Object.assign(document.createElement('div'), { className: 'tools-divider' });
  const webhookTitle = Object.assign(document.createElement('div'), { className: 'tools-title', textContent: t('bar.webhooksTitle') });
  const webhookRows = webhooks.map((hook) => switchRow(TOOL_ICON, hook.name, hook.enabled, { webhookId: hook.id }));
  const webhookGroup = webhookRows.length ? [divider(), webhookTitle, ...webhookRows] : [];
  const mcpTitle = Object.assign(document.createElement('div'), { className: 'tools-title', textContent: t('bar.mcpTitle') });
  const mcpRows = mcpServers.map((server) => switchRow(TOOL_ICON, server.name, server.enabled, { mcpId: server.id }));
  const mcpGroup = mcpRows.length ? [divider(), mcpTitle, ...mcpRows] : [];
  const actions = switchRow(POINTER_ICON, t('options.allowActions'), allowActions, { allowActions: '' });
  const manage = document.createElement('button');
  manage.type = 'button';
  manage.className = 'tools-row tools-manage';
  manage.innerHTML = `${SETTINGS_ICON}<span class="tools-label"></span>`;
  manage.querySelector('.tools-label').textContent = t('bar.manageTools');
  toolsPop.replaceChildren(title, ...(rows.length ? rows : [empty]), ...webhookGroup, ...mcpGroup, divider(), actions, divider(), manage);
}

/**
 * Store a webhook switch from the tools popover, refusing to turn on a tool that Save would refuse.
 * @param {HTMLInputElement} input
 * @returns {Promise<void>}
 */
export async function switchWebhook (input) {
  const webhooks = await loadWebhookTools();
  const hook = webhooks.find((item) => item.id === input.dataset.webhookId);
  if (!hook) {
    return;
  }
  const takenNames = webhooks.filter((item) => item.enabled && item.id !== hook.id).map((item) => item.name);
  const found = input.checked && findEnabledWebhookProblem([{ ...hook, enabled: true }], takenNames);
  if (found) {
    input.checked = false;
    const note = toolsPop.querySelector('.tools-problem') ?? Object.assign(document.createElement('p'), { className: 'tools-problem' });
    note.setAttribute('role', 'alert');
    note.textContent = t(`options.webhookProblem.${found.problem}`, { name: hook.name || t('options.toolUnnamed') });
    input.closest('.tools-row').after(note);

    return;
  }
  hook.enabled = input.checked;
  await saveWebhookTools(webhooks);
}
