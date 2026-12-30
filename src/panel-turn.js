import { t } from './i18n.js';
import { describeError, hostInstalled, isMissingHost, streamReply } from './llm.js';
import { hasNative } from './permissions.js';
import { mayWrite } from './conversation-claim.js';
import { followBottom, runExclusive } from './panel-session.js';
import { buildChain, cliModelName, loadCliModels, loadProviderKeys, loadSettings, providerLabel, rememberModelVersion, saveModelOverride } from './settings.js';
import { hostBrowserTools, loadBrowserTools } from './browser-tools.js';
import { loadWebhookHeaders, loadWebhookTools } from './webhook-tools.js';
import { loadMcpHeaders, loadMcpServers } from './mcp-tools.js';
import { loadMarkdown, noticedTools, replyRecords, thread } from './panel-dom.js';
import { addReplyActions, appendMessage, priorTranscript, recordMessage, setBusy } from './panel-messages.js';
import { youTubeVideoId } from './timestamps.js';
import { buildSystemPrompt, withLanguage } from './prompts.js';
import { openPageTools } from './webmcp.js';
import { openPageAttachments } from './page-attachments.js';
import { isNativeProvider } from './providers/catalog.js';
import { fasterGeminiModel, modelEfforts, resolveEffort } from './providers.js';
import { watchWait } from './panel-wait.js';
import { createThinking } from './panel-thinking.js';
import { isBuiltinProvider } from './builtin-ai.js';
import { renderContext } from './panel-composer.js';
import { markFirstAnswer } from './panel-notices.js';
import { renderUsage } from './panel-usage.js';
import { errorDetail, permissionAction, showError } from './panel-errors.js';
import { needsOnboarding } from './onboarding/setup.js';
import { offerSetup } from './panel-history.js';
import { leaveIfDeleted } from './panel-persist.js';
import { getActiveTab } from './page-context.js';
import { state } from './panel-state.js';
import { untilStopped } from './until-stopped.js';
import { lessonsPrompt, loadLessons } from './feedback-lessons.js';

/**
 * Drop the CLI steps while Margin cannot reach their native host, so a new user's first answer comes from a provider that works.
 * A CLI picked in the chat bar stays, and so does a chain of CLIs alone, since their error is then the useful one.
 * @param {Array<{ provider: string }>} chain
 * @returns {Promise<Array<{ provider: string }>>}
 */
export async function reachableChain (chain) {
  const optional = (step) => isNativeProvider(step.provider) && step.provider !== state.modelOverride?.provider;
  if (!chain.some(optional) || chain.every((step) => isNativeProvider(step.provider))) {
    return chain;
  }

  return await hasNative() && await hostInstalled() ? chain : chain.filter((step) => !optional(step));
}

/**
 * Shorten a provider failure reason for display.
 * @param {string} reason
 * @param {string} [generic] what to show when the reason matches no known cause
 * @returns {string}
 */
export function shortReason (reason, generic = t('reason.failed')) {
  if (/usage limit|rate limit|quota|429|exceeded|too many/i.test(reason)) {
    return t('reason.quota');
  }
  if (/HTTP (502|503|529)\b/.test(reason)) {
    return t('reason.busy');
  }
  if (isMissingHost(reason)) {
    return t('reason.noHost');
  }
  if (/HTTP 40[13]|invalid api key|incorrect api key/i.test(reason)) {
    return t('reason.badKey');
  }
  if (/log ?in|auth|unauthori/i.test(reason)) {
    return t('reason.login');
  }
  if (reason === t('error.nativeAccess')) {
    return t('reason.noAccess');
  }

  return generic;
}

/**
 * Show the exact webhook request above a reply and wait for Allow or Deny; Stop counts as Deny.
 * @param {HTMLElement} replyElement
 * @param {{ tool: import('./webhook-tools.js').WebhookTool, request: import('./webhook-tools.js').WebhookRequest, signal: AbortSignal }} call
 * @returns {Promise<boolean>}
 */
export function confirmToolCall (replyElement, { tool, request, signal }) {
  const card = document.createElement('div');
  card.className = 'message tool-call enter';
  card.setAttribute('role', 'alert');
  card.innerHTML = '<p class="tool-call-head"></p><pre class="tool-call-request"></pre><div class="tool-call-actions"><button type="button" class="tool-call-action is-primary" data-tool-answer="allow"></button><button type="button" class="tool-call-action" data-tool-answer="deny"></button></div>';
  card.querySelector('.tool-call-head').textContent = t('tool.confirm', { name: tool.name });
  const headerLines = Object.keys(request.headers).map((name) => `${name}: ${/^content-type$/i.test(name) ? request.headers[name] : '••••'}`);
  card.querySelector('.tool-call-request').textContent = [`${request.method} ${request.url}`, ...headerLines, ...(request.body ? ['', request.body] : [])].join('\n');
  card.querySelector('[data-tool-answer="allow"]').textContent = t('tool.allow');
  card.querySelector('[data-tool-answer="deny"]').textContent = t('tool.deny');
  replyElement.before(card);
  followBottom();

  return new Promise((resolve) => {
    const settle = (allowed) => {
      signal.removeEventListener('abort', onAbort);
      card.querySelector('.tool-call-actions').remove();
      card.classList.add(allowed ? 'is-allowed' : 'is-denied');
      card.querySelector('.tool-call-head').textContent = t(allowed ? 'tool.allowed' : 'tool.denied', { name: tool.name });
      resolve(allowed);
    };
    const onAbort = () => settle(false);
    signal.addEventListener('abort', onAbort, { once: true });
    card.querySelector('.tool-call-actions').addEventListener('click', (event) => {
      const answer = event.target.closest('[data-tool-answer]')?.dataset.toolAnswer;
      if (answer) {
        settle(answer === 'allow');
      }
    });
  });
}

/**
 * Tell screen readers once how a reply ended, since the streaming thread itself stays silent.
 * @param {string} message empty when an error card speaks for itself
 */
function announceReply (message) {
  const status = document.getElementById('reply-status');
  status.textContent = '';
  if (message) {
    setTimeout(() => { status.textContent = message; }, 50);
  }
}

/**
 * Tell whether the thread already says a provider is passed over, with no newer failure since.
 * @param {string} provider
 * @returns {boolean}
 */
function isSkipShown (provider) {
  const notes = [...thread.querySelectorAll('.is-fallback')];

  return notes.slice(notes.findLastIndex((note) => !note.dataset.skipped) + 1).some((note) => note.dataset.skipped === provider);
}

/**
 * Add a note saying why another provider answers.
 * @param {'chat.fallback' | 'chat.skipped'} key
 * @param {object} settings
 * @param {{ from: string, to: string, reason: string }} event
 * @returns {HTMLElement}
 */
function chainNote (key, settings, { from, to, reason }) {
  const note = appendMessage('meta', t(key, { from: providerLabel(settings, from), reason: shortReason(reason), to: providerLabel(settings, to) }));
  note.title = reason;
  note.classList.add('is-fallback');

  return note;
}

/**
 * Send one user turn through the provider chain and stream the reply into the thread.
 * @param {string | Array<object>} content
 * @param {{ profile: string, useBrowserTools: boolean, readAttachments?: boolean, task?: string }} route task names the skill, or chat, whose learned rules apply
 * @returns {Promise<boolean>} false when the turn ended in an error or was stopped
 */
export async function runTurn (content, { profile, useBrowserTools, readAttachments = useBrowserTools, task = 'chat' }) {
  const conversation = state.conversation;
  const controller = state.activeRequest ?? new AbortController();
  state.activeRequest = controller;
  setBusy(true);
  let ok = true;
  let settleTurn;
  state.pendingTurn = new Promise((resolve) => {
    settleTurn = resolve;
  });
  let setup;
  try {
    setup = await Promise.all([loadSettings(), loadProviderKeys(), loadBrowserTools(), loadWebhookTools(), loadWebhookHeaders(), loadMcpServers(), loadMcpHeaders(), loadMarkdown(), loadLessons()]);
  } catch (error) {
    if (state.activeRequest === controller) {
      state.activeRequest = null;
      setBusy(false);
    }
    settleTurn();
    throw error;
  }
  if (controller.signal.aborted || state.conversation !== conversation) {
    if (state.activeRequest === controller) {
      state.activeRequest = null;
      setBusy(false);
    }
    try {
      await leaveIfDeleted(conversation);
    } finally {
      settleTurn();
    }

    return false;
  }
  const [settings, providerKeys, browserTools, webhookTools, webhookHeaders, mcpServers, mcpHeaders, { createStreamRenderer }, lessons] = setup;
  const mcpNotices = new Set();
  for (const list of thread.querySelectorAll('.suggestions')) {
    list.remove();
  }
  const replyElement = appendMessage('assistant');
  const thinking = createThinking(replyElement);
  const body = document.createElement('div');
  let renderer = null;
  let turnUsage = null;
  let modelVersion = '';
  let waitingProvider = '';
  let switchTo = null;
  const wait = watchWait(thinking, (model) => {
    switchTo = { provider: waitingProvider, model };
    controller.abort();
  });

  let working = true;
  const ensureRenderer = () => {
    if (working) {
      working = false;
      wait.stop();
      thinking.done();
    }
    if (!renderer) {
      replyElement.append(body);
      renderer = createStreamRenderer(body, { timestamps: Boolean(youTubeVideoId(conversation?.url ?? '')) });
    }
  };

  try {
    const chain = await reachableChain(buildChain(settings, profile, state.modelOverride));
    const callsPage = chain.some(({ provider }) => !isNativeProvider(provider) && !isBuiltinProvider(provider));
    const [pageTools, pageAttachments] = await untilStopped(Promise.all([
      callsPage && useBrowserTools && settings.pageTools ? openPageTools() : null,
      callsPage && readAttachments && !state.pageExcluded ? openPageAttachments(controller.signal) : null,
    ]), controller.signal);
    const reply = await streamReply({
      chain,
      language: settings.language,
      providers: settings.providers,
      providerKeys,
      system: [buildSystemPrompt(settings.language, settings.roles), lessonsPrompt(lessons, task)].filter(Boolean).join('\n\n'),
      content: withLanguage(content, settings.language),
      sessions: conversation?.sessions ?? {},
      accountOrder: settings.accountOrder,
      accountsOff: settings.accountsOff, accountSelection: settings.accountSelection,
      transcript: priorTranscript(conversation),
      allowActions: settings.allowActions,
      browserTools: useBrowserTools ? hostBrowserTools(browserTools) : [],
      webhookTools: useBrowserTools ? webhookTools : [],
      webhookHeaders,
      mcpServers: useBrowserTools ? mcpServers : [],
      pageTools,
      pageAttachments,
      mcpHeaders,
      remembersFailures: true,
      confirmTool: (call) => confirmToolCall(replyElement, call),
      signal: controller.signal,
      onText: (text) => {
        if (!replyElement.isConnected) {
          return;
        }
        ensureRenderer();
        renderer.push(text);
      },
      onEvent: (event) => {
        if (!replyElement.isConnected) {
          return;
        }
        if (event.type === 'provider') {
          modelVersion = '';
          thinking.setLabel(`${providerLabel(settings, event.provider)} · ${event.model}`);
          waitingProvider = event.provider;
          wait.restart(fasterModel(settings, event.provider, event.model));
        } else if (event.type === 'model-version') {
          modelVersion = event.version;
          rememberModelVersion(event.provider, event.model, event.version);
        } else if (event.type === 'usage') {
          turnUsage = { input: event.input, output: event.output };
        } else if (event.type === 'step-failed') {
          thinking.failStep(event.doneLabel);
        } else if (event.type === 'activity') {
          if (event.step) {
            working = true;
            thinking.addStep(event.label, event.doneLabel);
          } else {
            thinking.setLabel(event.label);
          }
          if (working) {
            wait.restart();
          }
        } else if (event.type === 'notice' && event.code === 'tool-limit') {
          replyElement.before(appendMessage('meta', t('chat.toolLimit', { n: event.rounds })));
        } else if (event.type === 'notice' && event.code === 'mcp-failed' && event.local) {
          if (!noticedTools.has(`local|${event.label}`)) {
            noticedTools.add(`local|${event.label}`);
            replyElement.before(appendMessage('meta', t('chat.mcpFailed', { name: event.label, reason: shortReason(event.reason, event.reason.split('\n')[0].slice(0, 80)) })));
          }
        } else if (event.type === 'notice' && event.code.startsWith('mcp-')) {
          if (!mcpNotices.has(`${event.code}|${event.label}`)) {
            mcpNotices.add(`${event.code}|${event.label}`);
            replyElement.before(appendMessage('meta', t(`chat.${{ 'mcp-failed': 'mcpFailed', 'mcp-signin': 'mcpSignIn', 'mcp-review': 'mcpReview' }[event.code]}`, { name: event.label, reason: shortReason(event.reason ?? '', (event.reason ?? '').split('\n')[0].slice(0, 80)) })));
          }
        } else if (event.type === 'notice' && event.code === 'account-switched') {
          replyElement.before(appendMessage('meta', t('chat.accountSwitched', { name: event.label })));
        } else if (event.type === 'notice' && event.code === 'tool-access') {
          replyElement.before(appendMessage('meta', t('chat.toolAccess', { name: event.label, host: event.host })));
        } else if (event.type === 'notice' && ['tool-missing', 'tool-denied'].includes(event.code) && !noticedTools.has(event.label)) {
          noticedTools.add(event.label);
          replyElement.before(appendMessage('meta', t(event.code === 'tool-denied' ? 'chat.toolDenied' : 'chat.toolMissing', { name: event.label })));
        } else if (event.type === 'fallback' && !(state.onboardingShown && isMissingHost(event.reason))) {
          if (renderer) {
            renderer = null;
            body.remove();
            working = true;
            thinking.resume();
          }
          replyElement.before(chainNote('chat.fallback', settings, event));
        } else if (event.type === 'skipped' && !isSkipShown(event.from)) {
          const note = chainNote('chat.skipped', settings, event);
          note.dataset.skipped = event.from;
          replyElement.before(note);
        }
      },
    });

    ensureRenderer();
    await renderer.drain();
    const { markdown, suggestions } = renderer.finish();
    loadMarkdown().then(({ renderDiagrams }) => renderDiagrams(replyElement)).catch(() => {});
    const models = await loadCliModels();
    const versionKey = `${reply.provider}:${reply.model}`;
    const modelLabel = isNativeProvider(reply.provider)
      ? cliModelName(reply.provider, reply.model, { ...models, versions: { ...models.versions, ...(modelVersion ? { [versionKey]: modelVersion } : {}) } }).label
      : reply.model;
    const replyLabel = isBuiltinProvider(reply.provider) ? providerLabel(settings, reply.provider) : `${providerLabel(settings, reply.provider)} · ${modelLabel}`;
    const costNote = t(isBuiltinProvider(reply.provider) ? 'usage.free' : isNativeProvider(reply.provider) ? 'usage.inPlan' : 'usage.api');
    const session = reply.sessionId ? { [reply.provider]: reply.sessionId } : null;
    const recorded = await recordMessage('assistant', markdown, { provider: replyLabel, suggestions, task, ...(turnUsage ? { usage: turnUsage } : {}) }, conversation, { session });
    if (replyElement.isConnected) {
      addReplyActions(replyElement, markdown, { providerLabel: replyLabel, suggestions, usage: turnUsage, costNote });
      replyRecords.set(replyElement, recorded);
    }
    if (recorded && (replyElement.isConnected || state.conversation === conversation)) {
      followBottom();
      renderContext();
      markFirstAnswer();
      renderUsage({ fresh: true });
    }
  } catch (error) {
    let onThread = replyElement.isConnected;
    const partial = renderer?.finish().markdown ?? '';
    if (!partial) {
      replyElement.remove();
      onThread = onThread && !(await leaveIfDeleted(conversation));
    } else {
      const recorded = await recordMessage('assistant', partial, { task }, conversation);
      onThread = onThread && replyElement.isConnected;
      if (onThread) {
        replyRecords.set(replyElement, recorded);
      }
    }
    ok = false;
    if (!onThread) {
      // noop
    } else if (switchTo) {
      appendMessage('meta', t('wait.switched', { model: switchTo.model.replace(/^models\//, '') }));
    } else if (controller.signal.aborted) {
      appendMessage('meta', t(controller.signal.reason?.steer ? 'chat.steered' : 'chat.stopped'));
    } else {
      const noAi = state.onboardingShown && isMissingHost(error);
      const errorElement = showError(noAi ? t('error.noAi') : describeError(error), {
        detail: noAi ? t('error.hostMissing') : error?.siteAccess || error?.allSites ? t('permission.otherRoutes') : errorDetail(error),
        action: permissionAction(error),
        retry: (card) => runExclusive(async () => {
          if (await runTurn(content, { profile, useBrowserTools, task })) {
            card.remove();
          }
        }),
      });
      if (await needsOnboarding() && !errorElement.querySelector('.error-setup')) {
        offerSetup(errorElement);
      }
    }
  } finally {
    wait.stop();
    thinking.done();
    if (state.activeRequest === controller) {
      state.activeRequest = null;
      setBusy(false);
    }
    settleTurn();
    announceReply(state.conversation !== conversation ? '' : ok ? t('reply.ready') : controller.signal.aborted && !switchTo ? t(controller.signal.reason?.steer ? 'chat.steered' : 'chat.stopped') : '');
  }
  if (switchTo && state.conversation === conversation && mayWrite(conversation.id)) {
    return await rerunWith(switchTo, settings, content, { profile, useBrowserTools, task }, conversation);
  }

  return ok;
}

/**
 * Name a faster model of the same Gemini provider, or nothing for other providers.
 * @param {object} settings
 * @param {string} providerId
 * @param {string} model
 * @returns {string}
 */
function fasterModel (settings, providerId, model) {
  const provider = settings.providers.find((item) => item.id === providerId);

  return provider?.preset === 'gemini' ? fasterGeminiModel(provider.models ?? [], model) : '';
}

/**
 * Pin the chat to another model of the provider that kept the user waiting, then ask again.
 * @param {{ provider: string, model: string }} target
 * @param {object} settings
 * @param {string | Array<object>} content
 * @param {{ profile: string, useBrowserTools: boolean, readAttachments?: boolean, task?: string }} route task names the skill, or chat, whose learned rules apply
 * @param {object} conversation the conversation the turn started from, which the rerun does nothing without
 * @returns {Promise<boolean>}
 */
async function rerunWith ({ provider: providerId, model }, settings, content, route, conversation) {
  const provider = settings.providers.find((item) => item.id === providerId);
  const effort = resolveEffort(modelEfforts(provider, model), settings.taskModels.chat?.[providerId]?.effort);
  state.modelOverride = { provider: providerId, model, ...(effort ? { effort } : {}) };
  await saveModelOverride(state.modelOverride);
  if (state.conversation !== conversation || !mayWrite(conversation.id)) {
    return false;
  }

  return await runTurn(content, route);
}

/**
 * Return the active tab title and URL, or null for non-web tabs.
 * @returns {Promise<{ title: string, url: string } | null>}
 */
export async function readActiveTab () {
  try {
    const tab = await getActiveTab();

    return { title: tab.title ?? '', url: tab.url };
  } catch {
    return null;
  }
}
