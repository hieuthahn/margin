/**
 * Tell whether a URL names a server on this machine: localhost, 127.0.0.0/8 or ::1.
 * @param {URL} url
 * @returns {boolean}
 */
function isLoopback (url) {
  return url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
}

/**
 * Tell whether a secret sent to this URL could be read on the way, which holds for anything but https and loopback.
 * @param {string} address
 * @returns {boolean}
 */
export function exposesSecret (address) {
  if (!URL.canParse(address)) {
    return true;
  }
  const url = new URL(address);

  return url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url));
}

/**
 * Return the host of a URL for messages, or the text itself when it does not parse.
 * @param {string} address
 * @returns {string}
 */
export function hostOf (address) {
  return URL.canParse(address) ? new URL(address).host : address;
}
