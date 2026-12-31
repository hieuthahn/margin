/**
 * Tell whether the in-page sidebar can be injected into a tab with this URL.
 * @param {string | undefined} url
 * @returns {boolean}
 */
export function canHostOverlay (url) {
  return /^https?:\/\//.test(url ?? '') && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org)(?:[/?#]|$)/.test(url);
}
