import { TOOL_NAME_PATTERN } from './browser-tools.js';
import { t } from './i18n.js';
import { hasOrigin } from './permissions.js';
import { exposesSecret, hostOf } from './secure-url.js';
import { hideSentSecrets, rememberSentSecrets } from './sent-secrets.js';
import { parseArguments } from './tool-loop.js';

const TOOLS_KEY = 'webhookTools';
const HEADERS_KEY = 'webhookHeaders';
const RESULT_LIMIT = 8000;
const DEFAULT_TIMEOUT_SECONDS = 20;
export const TOOL_CHANGED = 'The user removed, turned off or changed this tool in Settings after this turn started, so Margin did not run it. Do not call it again in this turn.';
const PLACEHOLDER = /\{\{\s*([A-Za-z_][\w]*)\s*\}\}/g;

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   description: string,
 *   inputSchema: string,
 *   url: string,
 *   method: 'POST' | 'GET',
 *   bodyTemplate: string,
 *   timeoutSeconds: number,
 *   enabled: boolean,
 * }} WebhookTool
 */

/**
 * @typedef {{ url: string, method: 'POST' | 'GET', headers: Record<string, string>, body: string }} WebhookRequest
 */

/**
 * Fill missing fields of a stored webhook tool.
 * @param {Partial<WebhookTool>} raw
 * @returns {WebhookTool}
 */
function normalizeWebhook (raw) {
  const timeout = Number(raw.timeoutSeconds);

  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? '').trim(),
    description: String(raw.description ?? ''),
    inputSchema: String(raw.inputSchema ?? ''),
    url: String(raw.url ?? '').trim(),
    method: raw.method === 'GET' ? 'GET' : 'POST',
    bodyTemplate: String(raw.bodyTemplate ?? ''),
    timeoutSeconds: Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, 120) : DEFAULT_TIMEOUT_SECONDS,
    enabled: raw.enabled !== false,
  };
}

/**
 * Load the webhook tools.
 * @returns {Promise<Array<WebhookTool>>}
 */
export async function loadWebhookTools () {
  const stored = await chrome.storage.local.get(TOOLS_KEY);

  return (stored[TOOLS_KEY] ?? []).map(normalizeWebhook);
}

/**
 * Persist the webhook tools.
 * @param {Array<WebhookTool>} tools
 * @returns {Promise<void>}
 */
export async function saveWebhookTools (tools) {
  await chrome.storage.local.set({ [TOOLS_KEY]: tools.map(normalizeWebhook) });
}

/**
 * Load the header lines of each webhook tool, kept apart like API keys because they often carry tokens.
 * @returns {Promise<Record<string, string>>}
 */
export async function loadWebhookHeaders () {
  const stored = await chrome.storage.local.get(HEADERS_KEY);

  return stored[HEADERS_KEY] ?? {};
}

/**
 * Persist the header lines of each webhook tool.
 * @param {Record<string, string>} headers
 * @returns {Promise<void>}
 */
export async function saveWebhookHeaders (headers) {
  await chrome.storage.local.set({ [HEADERS_KEY]: headers });
}

/**
 * Parse "Name: value" lines into a header record, skipping lines without a name.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseHeaderLines (text) {
  const headers = {};
  for (const line of String(text ?? '').split('\n')) {
    const colon = line.indexOf(':');
    const name = colon > 0 ? line.slice(0, colon).trim() : '';
    if (/^[\w-]+$/.test(name)) {
      headers[name] = line.slice(colon + 1).trim();
    }
  }

  return headers;
}

/**
 * Parse a tool's input schema, or return null when it is not a JSON object.
 * @param {string} text
 * @returns {object | null}
 */
export function parseSchema (text) {
  if (!text.trim()) {
    return { type: 'object', properties: {} };
  }
  try {
    const schema = JSON.parse(text);

    return schema && typeof schema === 'object' && !Array.isArray(schema) ? schema : null;
  } catch {
    return null;
  }
}

/**
 * Return the first problem that would stop a webhook tool from being offered, or null.
 * @param {Array<WebhookTool>} tools
 * @param {Array<string>} takenNames - names already used by other tools
 * @returns {{ tool: WebhookTool, problem: 'name' | 'duplicate' | 'url' | 'schema' } | null}
 */
export function findWebhookProblem (tools, takenNames = []) {
  const seen = new Set(takenNames);
  for (const tool of tools) {
    if (!TOOL_NAME_PATTERN.test(tool.name)) {
      return { tool, problem: 'name' };
    }
    if (seen.has(tool.name)) {
      return { tool, problem: 'duplicate' };
    }
    seen.add(tool.name);
    if (!URL.canParse(tool.url) || !/^https?:$/.test(new URL(tool.url).protocol)) {
      return { tool, problem: 'url' };
    }
    if (!parseSchema(tool.inputSchema)) {
      return { tool, problem: 'schema' };
    }
  }

  return null;
}

/**
 * Return the first problem that stops Save among the enabled webhook tools, plain http included, or null.
 * @param {Array<WebhookTool>} tools
 * @param {Array<string>} takenNames - names already used by other tools
 * @returns {{ tool: WebhookTool, problem: 'name' | 'duplicate' | 'url' | 'schema' | 'insecure' } | null}
 */
export function findEnabledWebhookProblem (tools, takenNames = []) {
  const enabled = tools.filter((tool) => tool.enabled);
  const insecure = enabled.find((tool) => exposesSecret(tool.url));

  return findWebhookProblem(enabled, takenNames) ?? (insecure ? { tool: insecure, problem: 'insecure' } : null);
}

/**
 * Describe the enabled webhook tools in the OpenAI function-calling shape.
 * @param {Array<WebhookTool>} tools
 * @returns {Array<{ type: 'function', function: { name: string, description: string, parameters: object } }>}
 */
export function toFunctionTools (tools) {
  return tools.filter((tool) => tool.enabled && !findWebhookProblem([tool])).map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: parseSchema(tool.inputSchema) },
  }));
}

/**
 * Fill a template's {{name}} placeholders from the arguments, encoding each value for where it lands.
 * @param {string} template
 * @param {Record<string, unknown>} args
 * @param {(value: string) => string} encode
 * @returns {string}
 */
function fill (template, args, encode) {
  return template.replace(PLACEHOLDER, (_, key) => {
    const value = args[key];
    const text = value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value);

    return encode(text);
  });
}

/**
 * Build the exact request a webhook call will send, so the user approves what really goes out.
 * @param {WebhookTool} tool
 * @param {Record<string, unknown>} args
 * @param {string} headerLines
 * @returns {WebhookRequest}
 */
export function buildWebhookRequest (tool, args, headerLines = '') {
  const url = fill(tool.url, args, encodeURIComponent);
  const headers = parseHeaderLines(headerLines);
  if (tool.method === 'GET') {
    return { url, method: 'GET', headers, body: '' };
  }
  const body = tool.bodyTemplate.trim()
    ? fill(tool.bodyTemplate, args, (text) => JSON.stringify(text).slice(1, -1))
    : JSON.stringify(args);
  if (!Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }

  return { url, method: 'POST', headers, body };
}

/**
 * Tell the model why a call must not go out: the settings no longer build the request the user approved.
 * @param {WebhookTool} tool
 * @param {Record<string, unknown>} args
 * @param {WebhookRequest} approved
 * @returns {Promise<string>} empty when the call may run
 */
export async function webhookRefusal (tool, args, approved) {
  try {
    const stored = await chrome.storage.local.get([TOOLS_KEY, HEADERS_KEY]);
    const now = (stored[TOOLS_KEY] ?? []).map(normalizeWebhook).find(({ id, enabled }) => enabled && id === tool.id);
    const request = now && buildWebhookRequest(now, args, stored[HEADERS_KEY]?.[tool.id] ?? '');

    return JSON.stringify(request) === JSON.stringify(approved) ? '' : TOOL_CHANGED;
  } catch {
    return 'Margin could not read its settings, so it did not run this tool.';
  }
}

/**
 * Send a webhook request and return its status and text, cut to a size the model can read.
 * @param {WebhookRequest} request
 * @param {{ timeoutSeconds: number, signal: AbortSignal }} options
 * @returns {Promise<{ status: number, text: string }>}
 */
export async function sendWebhook (request, { timeoutSeconds, signal }) {
  if (exposesSecret(request.url)) {
    const carriesHeaders = Object.keys(request.headers).some((name) => name.toLowerCase() !== 'content-type');
    throw new Error(t(carriesHeaders ? 'error.insecureHeaders' : 'error.insecureWebhook', { host: hostOf(request.url) }));
  }
  rememberSentSecrets(request.headers);
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.method === 'GET' ? undefined : request.body,
    redirect: 'manual',
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutSeconds * 1000)]),
  });
  // A followed redirect would carry the custom headers to whatever host it names.
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    return { status: 0, text: 'The webhook answered with a redirect, which Margin does not follow. Point the tool at the final URL.' };
  }
  const text = hideSentSecrets(await response.text());

  return { status: response.status, text: text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}\n[cut at ${RESULT_LIMIT} characters]` : text };
}

/**
 * Run one webhook tool call after the user approves the exact request, returning text for the model.
 * @param {import('./tool-loop.js').ToolCall} call
 * @param {{
 *   webhookTools: Array<WebhookTool>,
 *   webhookHeaders: Record<string, string>,
 *   confirmTool: (request: { tool: WebhookTool, request: WebhookRequest, signal: AbortSignal }) => Promise<boolean>,
 *   signal: AbortSignal,
 *   onEvent: (event: object) => void,
 * }} context
 * @returns {Promise<string>}
 */
export async function callWebhook (call, { webhookTools, webhookHeaders, confirmTool, signal, onEvent }) {
  const tool = webhookTools.find((candidate) => candidate.enabled && candidate.name === call.name);
  if (!tool) {
    return `There is no tool named ${call.name}.`;
  }
  const args = parseArguments(call.arguments);
  if (!args) {
    return 'The arguments were not valid JSON. Call the tool again with a JSON object.';
  }
  const request = buildWebhookRequest(tool, args, webhookHeaders[tool.id] ?? '');
  if (!await hasOrigin(request.url)) {
    onEvent({ type: 'notice', code: 'tool-access', label: tool.name, host: hostOf(request.url) });

    return `Margin may not reach ${hostOf(request.url)}. Tell the user to allow it in Settings, under Webhook tools.`;
  }
  if (!await confirmTool({ tool, request, signal })) {
    return 'The user declined this call. Do not retry it unless the user asks.';
  }
  const refusal = await webhookRefusal(tool, args, request);
  if (refusal) {
    return refusal;
  }
  onEvent({ type: 'activity', step: true, label: t('tool.calling', { name: tool.name }), doneLabel: t('tool.called', { name: tool.name }) });
  onEvent({ type: 'tool-sent', name: tool.name });
  try {
    const { status, text } = await sendWebhook(request, { timeoutSeconds: tool.timeoutSeconds, signal });
    if (status >= 400) {
      onEvent({ type: 'step-failed', doneLabel: t('tool.failed', { name: tool.name }) });
    }

    return `HTTP ${status}\n${text}`;
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    onEvent({ type: 'step-failed', doneLabel: t('tool.failed', { name: tool.name }) });

    return error.name === 'TimeoutError' ? `The call timed out after ${tool.timeoutSeconds} seconds.` : `The call failed: ${error.message}`;
  }
}
