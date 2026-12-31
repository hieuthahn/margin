import { t } from './i18n.js';
import { assertLive } from './live-chain.js';
import { isCliActionLive, readLiveBrowserTools } from './mcp-live.js';
import { closeReason, connectHost } from './permissions.js';

const REPLY_TIMEOUTS = { 'ping': 4000, 'list-accounts': 4000, 'read-skill': 10_000 };

/**
 * Send requests to one native host process, each after the reply to the one before, and stop at the first failure.
 * @param {Array<object>} messages
 * @param {string} replyType
 * @returns {Promise<Array<object>>}
 */
export function requestHostInOrder (messages, replyType) {
  return new Promise((resolve, reject) => {
    if (messages.length === 0) {
      resolve([]);

      return;
    }
    const port = connectHost();
    const replies = [];
    let timer;
    const sendNext = () => {
      const message = messages[replies.length];
      const timeout = REPLY_TIMEOUTS[message.type];
      timer = timeout && setTimeout(() => {
        reject(new DOMException(t('onboard.cli.timeout'), 'TimeoutError'));
        port.disconnect();
      }, timeout);
      port.postMessage(message);
    };
    port.onMessage.addListener((reply) => {
      clearTimeout(timer);
      if (reply.type !== replyType) {
        port.disconnect();
        reject(new Error(reply.message ?? t('error.hostBadReply')));
      } else if (replies.push(reply) === messages.length) {
        port.disconnect();
        resolve(replies);
      } else {
        sendNext();
      }
    });
    port.onDisconnect.addListener(() => {
      clearTimeout(timer);
      reject(new Error(closeReason(port, { answered: replies.length > 0 }) ?? t('error.hostDisconnected')));
    });
    sendNext();
  });
}

/**
 * Send one request to the native host and wait for its reply of the expected type.
 * @param {object} message
 * @param {string} replyType
 * @returns {Promise<object>}
 */
export async function requestHost (message, replyType) {
  const [reply] = await requestHostInOrder([message], replyType);

  return reply;
}

/**
 * Show a browser action a CLI wants to run with its exact input, resolving true only when the user allows it and the settings still do.
 * @param {{ name: unknown, input: unknown }} message
 * @param {{ confirmTool?: Function, browserTools: Array<object>, signal: AbortSignal }} context
 * @returns {Promise<boolean>}
 */
async function confirmNativeTool ({ name, input }, { confirmTool, browserTools, signal }) {
  const label = String(name);
  const request = { method: 'MCP', url: label, headers: {}, body: JSON.stringify(input ?? {}, null, 2) };

  return Boolean(confirmTool) && await confirmTool({ tool: { name: label }, request, signal }) && await isCliActionLive(label, browserTools);
}

/**
 * Stream one reply from a CLI provider through the native host. An error after an action the user allowed carries toolRan, so nothing asks for the action again.
 * @param {{ provider: string, model: string, effort?: string }} step
 * @param {object} request
 * @returns {Promise<{ provider: string, model: string, sessionId: string }>}
 */
export function streamNative (step, { providers, providerKeys, system, content, sessions, accountOrder, accountsOff, accountSelection, transcript, allowActions, browserTools = [], confirmTool, signal, onText, onOutput, onToolCall, onEvent }) {
  return new Promise((resolve, reject) => {
    const port = connectHost();
    let checking = Array.isArray(accountSelection?.[step.provider]);
    let timer;
    let settled = false;
    let answered = false;
    let startedTools = [];
    let toolRan = false;
    const rejectWith = (message) => settle(() => reject(Object.assign(new Error(message), toolRan ? { toolRan } : {})));
    const settle = (callback) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        callback();
      }
    };
    const abort = () => {
      port.disconnect();
      settle(() => reject(new DOMException('Aborted', 'AbortError')));
    };
    signal.addEventListener('abort', abort);

    const fail = (message) => {
      port.disconnect();
      rejectWith(message);
    };
    const send = async (accounts) => {
      const live = browserTools.length ? await readLiveBrowserTools(browserTools) : { browserTools, allowActions: true };
      const current = accounts && browserTools.length === 0 ? accounts : await assertLive(step, { providers, providerKeys });
      startedTools = live.browserTools;
      if (!settled) {
        port.postMessage({ type: 'run', chain: [step], system, content, sessions, ...current, transcript, askActions: Boolean(allowActions && live.allowActions && confirmTool), browserTools: startedTools });
      }
    };
    port.onMessage.addListener((message) => {
      if (settled) return;
      if (checking) {
        checking = false;
        clearTimeout(timer);
        if (message.type !== 'pong' || message.accountSelection !== true) return fail(t('onboard.cli.upgrade'));
        send().catch((error) => fail(error.message));
        return;
      }
      answered = true;
      if (['output', 'activity', 'confirm-tool'].includes(message.type)) {
        onOutput();
      }
      if (['activity', 'confirm-tool'].includes(message.type)) {
        onToolCall();
      }
      if (toolRan && message.type === 'notice' && message.code === 'account-switched') {
        fail(t('error.limitAfterAction'));
      } else if (message.type === 'delta') {
        onText(message.text);
      } else if (message.type === 'done') {
        port.disconnect();
        settle(() => resolve({ provider: message.provider, model: message.model, sessionId: message.sessionId }));
      } else if (message.type === 'error') {
        fail(message.message.replace(/^\w+: /, ''));
      } else if (message.type === 'confirm-tool') {
        confirmNativeTool(message, { confirmTool, browserTools: startedTools, signal }).then((allowed) => {
          if (!settled) {
            toolRan ||= allowed;
            port.postMessage({ type: 'tool-answer', id: message.id, allowed });
          }
        });
      } else if (!['provider', 'output'].includes(message.type)) {
        onEvent(message);
      }
    });

    port.onDisconnect.addListener(() => {
      const reason = closeReason(port, { answered }) ?? t('error.hostDisconnected');
      rejectWith(reason);
    });

    if (checking) {
      timer = setTimeout(() => fail(t('onboard.cli.timeout')), 4000);
      port.postMessage({ type: 'ping' });
    } else send({ accountOrder, accountsOff, accountSelection }).catch((error) => fail(error.message));
  });
}
