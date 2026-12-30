const TOKEN_PREFIX = 'panelToken:';
const TOKEN_TTL_MS = 300_000;

/**
 * Arm a one-time token that lets a panel framed into this tab start; session storage keeps it from pages and content scripts.
 * @param {number} tabId
 * @param {string} [token]
 * @returns {Promise<string>}
 */
export async function mintPanelToken (tabId, token = crypto.randomUUID()) {
  const now = Date.now();
  const stored = await chrome.storage.session.get(null);
  const expired = Object.keys(stored).filter((key) => key.startsWith(TOKEN_PREFIX) && !(now - stored[key].at < TOKEN_TTL_MS));
  if (expired.length) {
    await chrome.storage.session.remove(expired);
  }
  await chrome.storage.session.set({ [`${TOKEN_PREFIX}${token}`]: { tab: tabId, at: now } });

  return token;
}

/**
 * Drop a token no frame will use.
 * @param {string} token
 * @returns {Promise<void>}
 */
export async function dropPanelToken (token) {
  await chrome.storage.session.remove(`${TOKEN_PREFIX}${token}`);
}

/**
 * Spend a token, telling whether it was armed for this tab and is still fresh.
 * @param {string | null} token
 * @param {number} tabId
 * @returns {Promise<boolean>}
 */
export async function claimPanelToken (token, tabId) {
  if (!token) {
    return false;
  }
  const key = `${TOKEN_PREFIX}${token}`;
  const { [key]: entry } = await chrome.storage.session.get(key);
  if (!entry) {
    return false;
  }
  await chrome.storage.session.remove(key);

  return entry.tab === tabId && Date.now() - entry.at < TOKEN_TTL_MS;
}
