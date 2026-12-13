import { t } from './i18n.js';
import { exposesSecret, hostOf } from './secure-url.js';

const ANTHROPIC_VERSION = '2023-06-01';
const STATUS_HINTS = Object.freeze({ 401: 'error.badKey', 404: 'error.notFound', 429: 'error.rateLimited' });

/**
 * Join a base URL and an endpoint path without doubling slashes.
 * @param {string} baseUrl
 * @param {string} path
 * @returns {string}
 */
export function endpoint (baseUrl, path) {
  return `${baseUrl.replace(/\/+$/, '')}/${path}`;
}

/**
 * Build request headers for a provider of the given kind.
 * Anthropic rejects calls with a browser Origin unless the direct-browser-access header opts in.
 * @param {string} apiKey
 * @param {'openai-compat' | 'anthropic'} [kind]
 * @returns {Record<string, string>}
 */
export function buildHeaders (apiKey, kind = 'openai-compat') {
  if (kind === 'anthropic') {
    return {
      'Content-Type': 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(apiKey ? { 'x-api-key': apiKey } : {}),
    };
  }

  return {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

/**
 * Tell whether a base URL points at a server on this machine.
 * @param {string} baseUrl
 * @returns {boolean}
 */
function isLocalUrl (baseUrl) {
  return /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(baseUrl);
}

/**
 * Turn a failed HTTP response into an error carrying the provider's own message; a local 403 is the origin check of Ollama and its kin.
 * @param {Response} response
 * @param {string} baseUrl
 * @returns {Promise<Error & { status: number }>}
 */
export async function responseError (response, baseUrl) {
  if (response.status === 403 && isLocalUrl(baseUrl)) {
    return Object.assign(new Error(t('error.localForbidden', { url: baseUrl })), { status: 403 });
  }
  if ([502, 503, 529].includes(response.status)) {
    return Object.assign(new Error(t('error.providerBusy', { status: response.status })), { status: response.status });
  }
  const body = await response.text().catch(() => '');
  let detail = /^\s*</.test(body) ? response.statusText : body.slice(0, 300);
  try {
    const json = JSON.parse(body);
    const parsed = Array.isArray(json) ? json[0] ?? {} : json;
    detail = parsed.error?.message ?? parsed.message ?? parsed.detail ?? detail;
  } catch {
    // noop
  }
  const hint = STATUS_HINTS[response.status];
  const lead = hint ? t(hint) : `HTTP ${response.status}${detail ? ':' : ''}`;
  const error = new Error([lead, detail].filter(Boolean).join(' '));
  error.status = response.status;

  return error;
}

/**
 * Explain a network failure, which for local servers is usually CORS or a stopped server.
 * @param {Error} error
 * @param {string} baseUrl
 * @returns {Error & { network?: boolean }}
 */
export function networkError (error, baseUrl) {
  if (error.name === 'AbortError' || error.status || error.network || error.refused) {
    return error;
  }
  const local = isLocalUrl(baseUrl);

  return Object.assign(new Error(local
    ? t('error.connectLocal', { url: baseUrl })
    : t('error.connect', { url: baseUrl, error: error.message })), { network: true });
}

function refusal (message, baseUrl, apiKey) {
  const host = hostOf(baseUrl);
  const safeHost = apiKey ? host.replaceAll(apiKey, '•••') : host;

  return Object.assign(new Error(t(message, { host: safeHost })), { refused: true });
}

export function providerErrorMessage (error, apiKey) {
  return error.refused || !apiKey ? error.message : error.message.replaceAll(apiKey, '•••');
}

/**
 * Send one provider request, refusing to put a key on a link others can read or to follow a redirect.
 * @param {string} baseUrl
 * @param {string} path
 * @param {RequestInit & { apiKey?: string, kind?: 'openai-compat' | 'anthropic' }} init
 * @returns {Promise<Response>} any status; network failures come back explained
 */
export async function providerFetch (baseUrl, path, { apiKey = '', kind = 'openai-compat', ...init }) {
  if (apiKey && exposesSecret(baseUrl)) {
    throw refusal('error.insecureKey', baseUrl, apiKey);
  }
  let response;
  try {
    response = await fetch(endpoint(baseUrl, path), { ...init, headers: buildHeaders(apiKey, kind), redirect: 'manual' });
  } catch (error) {
    throw networkError(error, baseUrl);
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    throw refusal('error.redirected', baseUrl, apiKey);
  }

  return response;
}
