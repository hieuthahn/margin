import { t } from './i18n.js';
import { declaresPermission } from './platform.js';

const ALL_SITES = Object.freeze(['http://*/*', 'https://*/*']);
const HOST_NAME = 'dev.margin.host';
const HOST_EXITED = /native host has exited/i;
const PERMISSION_ERROR = /must request permission to access|'activeTab' permission is required|Cannot access contents of url/i;

/**
 * Turn a page or API URL into the origin pattern Chrome grants, such as https://example.com/*.
 * @param {string} url
 * @returns {string | null}
 */
function originPattern (url) {
  return URL.canParse(url) && /^https?:$/.test(new URL(url).protocol) ? `${new URL(url).origin}/*` : null;
}

/**
 * Return the host of a URL for messages, or the URL itself when it does not parse.
 * @param {string} url
 * @returns {string}
 */
export function hostOf (url) {
  return URL.canParse(url) ? new URL(url).host : url;
}

/**
 * Tell whether Chrome lets Margin reach this origin without asking again.
 * @param {string} url
 * @returns {Promise<boolean>}
 */
export async function hasOrigin (url) {
  const pattern = originPattern(url);

  return pattern ? chrome.permissions.contains({ origins: [pattern] }) : false;
}

/**
 * Ask Chrome for access to one origin; call it from a click or key handler, since Chrome needs a user gesture.
 * @param {string} url
 * @returns {Promise<boolean>}
 */
export async function requestOrigin (url) {
  const pattern = originPattern(url);

  return pattern ? chrome.permissions.request({ origins: [pattern] }) : false;
}

/**
 * Ask Chrome in one prompt for every origin in the list, plus any optional permissions; call it from a click handler.
 * @param {Array<string>} urls
 * @param {Array<string>} [permissions]
 * @returns {Promise<boolean>}
 */
export async function requestOrigins (urls, permissions = []) {
  const patterns = [...new Set(urls.map(originPattern).filter(Boolean))];

  return patterns.length || permissions.length ? chrome.permissions.request({ origins: patterns, permissions: permissions.filter(declaresPermission) }) : true;
}

/**
 * Tell whether the user let Margin read every site.
 * @returns {Promise<boolean>}
 */
export function hasAllSites () {
  return chrome.permissions.contains({ origins: [...ALL_SITES] });
}

/**
 * Turn access to every site on or off.
 * @param {boolean} enabled
 * @returns {Promise<boolean>} whether every site is reachable afterwards
 */
export async function setAllSites (enabled) {
  if (enabled) {
    return chrome.permissions.request({ origins: [...ALL_SITES], permissions: ['tabGroups'].filter(declaresPermission) });
  }
  await chrome.permissions.remove({ origins: [...ALL_SITES], permissions: ['tabGroups'].filter(declaresPermission) });

  return false;
}

/**
 * Tell whether the user let Margin talk to the native host that runs Codex and Claude Code.
 * @returns {Promise<boolean>}
 */
export async function hasNative () {
  return declaresPermission('nativeMessaging') && chrome.permissions.contains({ permissions: ['nativeMessaging'] });
}

/**
 * Ask Chrome to let Margin talk to the native host; call it from a click handler.
 * @returns {Promise<boolean>}
 */
export function requestNative () {
  return chrome.permissions.request({ permissions: ['nativeMessaging'] });
}

/**
 * Build the error thrown when Margin may not yet talk to the native host.
 * @returns {Error & { nativeAccess: true }}
 */
export function nativeAccessError () {
  return Object.assign(new Error(t('error.nativeAccess')), { nativeAccess: true });
}

/**
 * Build the error thrown when Chrome hides the active tab's address, so only the shortcut or every-site access can help.
 * @returns {Error & { allSites: true }}
 */
export function hiddenTabError () {
  return Object.assign(new Error(t('error.tabHidden')), { allSites: true });
}

/**
 * Tell whether an error means Chrome blocked Margin from a page.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isPermissionError (error) {
  return PERMISSION_ERROR.test(String(error?.message ?? error));
}

/**
 * Build the error thrown when the user has not let Margin read a site, carrying the URL to ask for.
 * @param {string} url
 * @param {string} [key]
 * @returns {Error & { siteAccess: string }}
 */
export function siteAccessError (url, key = 'error.siteAccess') {
  return Object.assign(new Error(t(key, { host: hostOf(url) })), { siteAccess: url });
}

/**
 * Run a page read, asking for the site once when Chrome blocks it, and fail with a site access error when the user says no.
 * @template T
 * @param {string} url
 * @param {() => Promise<T>} read
 * @returns {Promise<T>}
 */
export async function withSiteAccess (url, read) {
  try {
    return await read();
  } catch (error) {
    if (!isPermissionError(error)) {
      throw error;
    }
    if (!await requestOrigin(url).catch(() => false)) {
      throw siteAccessError(url);
    }

    return read();
  }
}

/**
 * Open a port to the native host, failing with a permission error until the user grants native messaging.
 * @returns {chrome.runtime.Port}
 */
export function connectHost () {
  if (typeof chrome.runtime.connectNative !== 'function' || !declaresPermission('nativeMessaging')) {
    throw nativeAccessError();
  }

  return chrome.runtime.connectNative(HOST_NAME);
}

/**
 * Read why a native host port closed, which Firefox puts on the port and Chrome on runtime.lastError.
 * The browser's generic exit message before any reply means the host never started, so it becomes a hint to rerun the installer.
 * @param {chrome.runtime.Port & { error?: { message: string } | null }} port
 * @param {{ answered?: boolean }} [options] answered tells whether the host sent a message before closing
 * @returns {string | undefined}
 */
export function closeReason (port, { answered = true } = {}) {
  const reason = port.error?.message ?? chrome.runtime.lastError?.message;

  return !answered && reason && HOST_EXITED.test(reason) ? t('error.hostExited') : reason;
}
