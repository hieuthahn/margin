const MIN_SECRET_CHARS = 8;
const PUBLIC_HEADERS = /^(?:accept(?:-language|-encoding)?|content-type|user-agent|(?:.+-)?version)$/i;
const secrets = new Set();

/**
 * Remember the secret values of request headers, in this page's memory only.
 * @param {Record<string, string>} headers
 */
export function rememberSentSecrets (headers) {
  for (const [name, value] of Object.entries(headers)) {
    const secret = /^(?:proxy-)?authorization$/i.test(name) ? value.replace(/^\S+\s+/, '') : value;
    if (!PUBLIC_HEADERS.test(name) && secret.length >= MIN_SECRET_CHARS) {
      secrets.add(secret);
    }
  }
}

/**
 * Hide every remembered secret in text a server sent back, before the model reads it.
 * @param {string} text
 * @returns {string}
 */
export function hideSentSecrets (text) {
  return [...secrets].sort((a, b) => b.length - a.length).reduce((shown, secret) => shown.replaceAll(secret, '•••'), text);
}
