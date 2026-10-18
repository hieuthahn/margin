import { t } from './i18n.js';
import { isBuiltinProvider, streamBuiltin } from './builtin-ai.js';
import { isNativeProvider, modelEfforts, providerKind, resolveEffort, streamChat } from './providers.js';
import { loadCliModels, saveCliModels } from './settings.js';
import { hasOrigin, nativeAccessError, siteAccessError } from './permissions.js';

const HOST_NAME = 'dev.margin.host';

/**
 * Open a port to the native host, failing with a permission error until the user grants native messaging.
 * @returns {chrome.runtime.Port}
 */
function connectHost () {
  if (typeof chrome.runtime.connectNative !== 'function') {
    throw nativeAccessError();
  }

  return chrome.runtime.connectNative(HOST_NAME);
}

/**
 * Stream one reply from a CLI provider through the native host.
 * @param {{ provider: string, model: string, effort?: string }} step
 * @param {object} request
 * @returns {Promise<{ provider: string, model: string, sessionId: string }>}
 */
function streamNative (step, { system, content, sessions, transcript, allowActions, browserTools, signal, onText, onEvent }) {
  return new Promise((resolve, reject) => {
    const port = connectHost();
    let settled = false;
    const settle = (callback) => {
      if (!settled) {
        settled = true;
        signal.removeEventListener('abort', abort);
        callback();
      }
    };
    const abort = () => {
      port.disconnect();
      settle(() => reject(new DOMException('Aborted', 'AbortError')));
    };
    signal.addEventListener('abort', abort);

    port.onMessage.addListener((message) => {
      if (message.type === 'delta') {
        onText(message.text);
      } else if (message.type === 'done') {
        port.disconnect();
        settle(() => resolve({ provider: message.provider, model: message.model, sessionId: message.sessionId }));
      } else if (message.type === 'error') {
        port.disconnect();
        settle(() => reject(new Error(message.message.replace(/^\w+: /, ''))));
      } else if (message.type !== 'provider') {
        onEvent(message);
      }
    });

    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? t('error.hostDisconnected');
      settle(() => reject(new Error(reason)));
    });

    port.postMessage({ type: 'run', chain: [step], system, content, sessions, transcript, allowActions, browserTools });
  });
}

/**
 * Stream one reply from an HTTP provider straight from the extension.
 * @param {{ provider: string, model: string }} step
 * @param {object} request
 * @returns {Promise<{ provider: string, model: string, sessionId: null }>}
 */
async function streamHttp (step, { providers, providerKeys, system, content, transcript, signal, onText, onEvent }) {
  const config = providers.find((provider) => provider.id === step.provider);
  if (!config) {
    throw new Error(t('error.providerRemoved'));
  }
  await streamChat({
    provider: { baseUrl: config.baseUrl, apiKey: providerKeys[config.id] ?? '', kind: providerKind(config) },
    model: step.model,
    effort: resolveEffort(modelEfforts(config, step.model), step.effort),
    maxTokens: config.modelDetails?.[step.model]?.maxTokens,
    system,
    content,
    transcript,
    signal,
    onText,
    onNotice: (label) => onEvent({ type: 'activity', label }),
    onUsage: (usage) => onEvent({ type: 'usage', ...usage }),
  }).catch(async (error) => {
    throw error.network && !await hasOrigin(config.baseUrl) ? siteAccessError(config.baseUrl, 'error.providerAccess') : error;
  });

  return { provider: step.provider, model: step.model, sessionId: null };
}

/**
 * Stream a reply by trying each provider in the chain, falling back to the next one on failure.
 * @param {{
 *   chain: Array<{ provider: string, model: string, effort?: string }>,
 *   providers: Array<{ id: string, baseUrl: string }>,
 *   providerKeys: Record<string, string>,
 *   system: string,
 *   content: string | Array<object>,
 *   sessions: Record<string, string>,
 *   transcript: Array<{ role: string, text: string }>,
 *   allowActions: boolean,
 *   browserTools: Array<object>,
 *   language?: string,
 *   signal: AbortSignal,
 *   onText: (text: string) => void,
 *   onEvent: (event: { type: string, [key: string]: any }) => void,
 * }} request
 * @returns {Promise<{ provider: string, model: string, sessionId: string | null }>}
 */
export async function streamReply (request) {
  if (request.chain.length === 0) {
    throw new Error(t('error.noProvider'));
  }
  for (const [index, step] of request.chain.entries()) {
    request.onEvent({ type: 'provider', provider: step.provider, model: step.model, effort: step.effort });
    try {
      const run = isBuiltinProvider(step.provider) ? streamBuiltin : isNativeProvider(step.provider) ? streamNative : streamHttp;
      return await run(step, request);
    } catch (error) {
      if (request.signal.aborted) {
        throw error;
      }
      const next = request.chain[index + 1];
      if (!next) {
        throw error;
      }
      request.onEvent({ type: 'fallback', from: step.provider, to: next.provider, reason: error.message });
    }
  }

  throw new Error(t('error.noAnswer'));
}

/**
 * Send one request to the native host and wait for its reply of the expected type.
 * @param {object} message
 * @param {string} replyType
 * @returns {Promise<object>}
 */
function requestHost (message, replyType) {
  return new Promise((resolve, reject) => {
    const port = connectHost();
    port.onMessage.addListener((reply) => {
      port.disconnect();
      if (reply.type === replyType) {
        resolve(reply);
      } else {
        reject(new Error(reply.message ?? t('error.hostBadReply')));
      }
    });
    port.onDisconnect.addListener(() => {
      reject(new Error(chrome.runtime.lastError?.message ?? t('error.hostDisconnected')));
    });
    port.postMessage(message);
  });
}

/**
 * Lint a DESIGN.md through the native host and get its token exports.
 * @param {string} markdown
 * @returns {Promise<{ summary: { errors: number, warnings: number }, findings: Array<{ severity: string, path?: string, message: string }>, exports: Record<string, string | null> }>}
 */
export function inspectDesignMd (markdown) {
  return requestHost({ type: 'designmd', markdown }, 'designmd');
}

/**
 * Tell whether the native host is installed, so a missing host is told apart from one that failed.
 * @returns {Promise<boolean>}
 */
export async function hostInstalled () {
  if (typeof chrome.runtime.connectNative !== 'function') {
    return false;
  }
  try {
    await requestHost({ type: 'ping' }, 'pong');

    return true;
  } catch (error) {
    return !isMissingHost(error);
  }
}

/**
 * Ask the native host which models the ChatGPT and Claude CLIs offer.
 * @returns {Promise<{ chatgpt: { models?: Array<object>, error?: string }, claude: { models?: Array<object>, error?: string } }>}
 */
export function listCliModels () {
  return requestHost({ type: 'list-models' }, 'models');
}

const CLI_MODELS_TTL = 6 * 60 * 60 * 1000;

/**
 * Refresh the stored CLI model lists when they are missing, stale or forced; a CLI that fails keeps its last list.
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<{ chatgpt?: string, claude?: string }>} the error of each CLI that failed
 */
export async function syncCliModels ({ force = false } = {}) {
  const stored = await loadCliModels();
  if (!force && stored.fetchedAt && Date.now() - stored.fetchedAt < CLI_MODELS_TTL) {
    return {};
  }
  const reply = await listCliModels();
  await saveCliModels({ chatgpt: reply.chatgpt.models, claude: reply.claude.models });

  return Object.fromEntries(['chatgpt', 'claude'].filter((id) => reply[id].error).map((id) => [id, reply[id].error]));
}

/**
 * List the skills that Claude Code, Codex and other Agent Skills tools keep on this machine.
 * @returns {Promise<Array<{ source: string, path: string, folder: string, name: string, description: string }>>}
 */
export async function listLocalSkills () {
  return (await requestHost({ type: 'list-skills' }, 'skills')).skills;
}

/**
 * Read one local SKILL.md through the native host.
 * @param {string} path
 * @returns {Promise<string>}
 */
export async function readLocalSkill (path) {
  return (await requestHost({ type: 'read-skill', path }, 'skill')).text;
}

/**
 * Tell whether an error means the native host is not installed.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isMissingHost (error) {
  return /native messaging host not found|Specified native messaging host/i.test(String(error?.message ?? error));
}

/**
 * Turn a native host error into a short message for the panel.
 * @param {unknown} error
 * @returns {string}
 */
export function describeError (error) {
  const message = String(error?.message ?? error);
  if (isMissingHost(error)) {
    return t('error.hostMissing');
  }
  if (/forbidden/i.test(message)) {
    return t('error.hostForbidden');
  }

  return message;
}
