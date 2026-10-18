export const TOGGLE_COMMAND = 'toggle-sidebar';
export const SHORTCUTS_URL = 'chrome://extensions/shortcuts';

/**
 * Tell whether the browser runs on macOS, where shortcuts use Command instead of Ctrl.
 * @returns {boolean}
 */
export function isMac () {
  return (navigator.userAgentData?.platform ?? navigator.platform ?? '').toLowerCase().startsWith('mac');
}

const MAC_KEYS = Object.freeze({ Command: '⌘', Ctrl: '⌘', MacCtrl: '⌃', Alt: '⌥', Shift: '⇧' });

/**
 * Write a shortcut the way this system labels keys, so Firefox's Alt+Shift+M reads ⌥⇧M on macOS.
 * @param {string} combo
 * @returns {string}
 */
export function formatShortcut (combo) {
  return isMac() && combo.includes('+') ? combo.split('+').map((key) => MAC_KEYS[key] ?? key).join('') : combo;
}

/**
 * Return the shortcut the manifest suggests for this system.
 * @returns {string}
 */
export function suggestedShortcut () {
  const keys = chrome.runtime.getManifest().commands?.[TOGGLE_COMMAND]?.suggested_key ?? {};

  return formatShortcut((isMac() && keys.mac) || keys.default || '');
}

/**
 * Read the toggle shortcut and whether it ever fired, so the UI can tell a missing or blocked shortcut apart.
 * @returns {Promise<{ shortcut: string, usedAt: number, noticeHidden: boolean }>}
 */
export async function readShortcut () {
  const [commands, stored] = await Promise.all([
    chrome.commands.getAll(),
    chrome.storage.local.get(['shortcutUsedAt', 'shortcutNoticeHidden']),
  ]);
  const toggle = commands.find((command) => command.name === TOGGLE_COMMAND);

  return { shortcut: formatShortcut(toggle?.shortcut ?? ''), usedAt: stored.shortcutUsedAt ?? 0, noticeHidden: Boolean(stored.shortcutNoticeHidden) };
}

/**
 * Open the browser page where the user assigns extension shortcuts; extensions cannot set them in code.
 * @returns {Promise<void>}
 */
export async function openShortcutSettings () {
  if (globalThis.browser?.commands?.openShortcutSettings) {
    await globalThis.browser.commands.openShortcutSettings();

    return;
  }
  await chrome.tabs.create({ url: SHORTCUTS_URL });
}
