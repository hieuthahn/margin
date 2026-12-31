/**
 * Run one panel turn against fake servers: a.test and b.test are providers, every other host is a tool server the test answers for.
 * Importing this module installs globalThis.chrome before src/llm.js loads.
 */
const listeners = new Set();
export const env = { stored: {}, log: [], plan: {}, port: null };
export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
globalThis.location = new URL('chrome-extension://test/panel.html');
globalThis.chrome = {
  runtime: { getManifest: () => ({ version: '1', permissions: ['nativeMessaging'], optional_permissions: [] }), getURL: (path) => path, id: 'test', connectNative: () => env.port() },
  permissions: { contains: async () => true },
  storage: {
    local: { get: async () => structuredClone(env.stored), set: async (values) => { Object.assign(env.stored, structuredClone(values)); } },
    session: { get: async () => ({}), set: async () => {} },
    onChanged: { addListener: (listener) => listeners.add(listener) },
  },
  i18n: { getUILanguage: () => 'en' },
};
const { streamReply } = await import('../src/llm.js');
const { loadSettingsAndKeys } = await import('../src/settings.js');
const { hostBrowserTools, loadBrowserTools } = await import('../src/browser-tools.js');
const { loadWebhookHeaders, loadWebhookTools } = await import('../src/webhook-tools.js');
const { loadMcpHeaders, loadMcpServers } = await import('../src/mcp-tools.js');

/**
 * Save settings the way the settings page does, so open connections hear about it.
 * @param {object} values
 */
export function save (values) {
  Object.assign(env.stored, structuredClone(values));
  listeners.forEach((listener) => listener(Object.fromEntries(Object.keys(values).map((key) => [key, {}])), 'local'));
}

/**
 * Start a test over with two providers and no tools; connections kept by the test before close.
 */
export async function reset () {
  save({ mcpServers: [], mcpHeaders: {}, webhookTools: [], webhookHeaders: {}, mcpAuth: {}, browserTools: [] });
  await new Promise((resolve) => setTimeout(resolve, 5));
  Object.assign(env, { log: [], plan: {}, port: null });
  env.stored = {
    providers: ['a', 'b'].map((id) => ({ id, preset: 'custom', label: id, baseUrl: `https://${id}.test/v1`, defaultModel: id })),
    providerKeys: { a: 'k', b: 'k' },
    providerChain: ['a', 'b'].map((id) => ({ id, enabled: true })),
    allowActions: true, browserTools: [], webhookTools: [], webhookHeaders: {}, mcpServers: [], mcpHeaders: {}, mcpApproved: {},
  };
}

/**
 * Answer a chat request with text, or with one call per tool name.
 * @param {Array<string>} [calls]
 * @returns {Response}
 */
export function chat (calls = []) {
  const delta = calls.length ? { tool_calls: calls.map((name, index) => ({ index, id: `c${index}`, function: { name, arguments: '{}' } })) } : { content: 'done' };

  return new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`);
}

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input.url ?? input);
  const entry = { host: url.hostname, path: url.pathname, http: init.method ?? 'GET', headers: new Headers(init.headers), signal: init.signal, form: String(init.body ?? ''), body: String(init.body ?? '').startsWith('{') ? JSON.parse(init.body) : {} };
  env.log.push(entry);
  init.signal?.throwIfAborted();

  return env.plan[entry.host](entry);
};

/**
 * List the requests one host received.
 * @param {string} host
 * @returns {Array<string>}
 */
export const sentTo = (host) => env.log.filter((entry) => entry.host === host).map((entry) => entry.body.method ?? `${entry.http} ${entry.path}`);

/**
 * Run a turn whose provider a calls the given tools once, then answers. With onSilence, a stays silent, the user leaves it after onSilence ran, and b does the same instead.
 * @param {Array<string>} calls
 * @param {{ onCard?: () => unknown, onAsked?: () => void, onSilence?: () => void, pageTools?: object }} [on] onCard runs while a card waits for its Allow, and returns false to deny, onAsked while the model writes its calls
 * @returns {Promise<{ results: Array<string>, error: string, cards: number, notes: Array<string>, asked: string }>}
 */
export async function runTurn (calls, { onCard = () => {}, onAsked = () => {}, onSilence, pageTools = null } = {}) {
  let cards = 0;
  let leave = null;
  const notes = [];
  env.plan.a ??= () => null;
  const planned = env.plan.a;
  const answer = (entry) => {
    const own = planned(entry);
    if (own) {
      return own;
    }
    if (entry.body.messages.some((message) => message.role === 'tool')) {
      return chat();
    }
    onAsked();

    return chat(calls);
  };
  const stayUntilLeft = ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
    onSilence();
    leave();
  });
  Object.assign(env.plan, onSilence ? { 'a.test': stayUntilLeft, 'b.test': answer } : { 'a.test': answer, 'b.test': () => chat() });
  const { settings, providerKeys } = await loadSettingsAndKeys();
  const [webhookTools, webhookHeaders, mcpServers, mcpHeaders, browserTools] = await Promise.all([loadWebhookTools(), loadWebhookHeaders(), loadMcpServers(), loadMcpHeaders(), loadBrowserTools()]);
  const error = await streamReply({
    ...settings,
    chain: settings.providerChain.filter((step) => step.enabled).map(({ id }) => ({ provider: id, model: id })),
    providerKeys, webhookTools, webhookHeaders, mcpServers, mcpHeaders, pageTools,
    browserTools: hostBrowserTools(browserTools),
    system: 's', content: 'q', transcript: [], sessions: {},
    confirmTool: async () => { cards += 1; return await onCard() !== false; },
    signal: new AbortController().signal,
    onText: () => {},
    onEvent: ({ type, code, leave: leaveStep }) => {
      leave = type === 'provider' ? leaveStep : leave;
      if (['notice', 'step-failed', 'fallback', 'left'].includes(type)) {
        notes.push(code ?? type);
      }
    },
  }).then(() => '', (failure) => failure.message);
  const chats = env.log.filter((entry) => ['a.test', 'b.test'].includes(entry.host));

  return {
    cards, notes, error,
    asked: chats.map((entry) => entry.host[0]).join('>'),
    results: (chats.at(-1)?.body.messages ?? []).filter((message) => message.role === 'tool').map((message) => message.content),
  };
}
