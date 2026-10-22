export const CHROME_SCHEME = 'chrome-extension://';
export const FIREFOX_SCHEME = 'moz-extension://';

/**
 * Replace one string inside every string of a JSON-shaped value.
 * @param {any} value
 * @param {string} from
 * @param {string} to
 * @returns {any}
 */
function swap (value, from, to) {
  if (typeof value === 'string') {
    return value.replaceAll(from, to);
  }
  if (Array.isArray(value)) {
    return value.map((item) => swap(item, from, to));
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swap(item, from, to)]));
  }

  return value;
}

export const toFirefox = (value) => swap(value, CHROME_SCHEME, FIREFOX_SCHEME);
export const fromFirefox = (value) => swap(value, FIREFOX_SCHEME, CHROME_SCHEME);
