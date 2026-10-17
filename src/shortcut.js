export const TOGGLE_COMMAND = 'toggle-sidebar';
export const SHORTCUTS_URL = 'chrome://extensions/shortcuts';

/**
 * Tell whether the browser runs on macOS, where shortcuts use Command instead of Ctrl.
 * @returns {boolean}
 */
export function isMac () {
  return (navigator.userAgentData?.platform ?? navigator.platform ?? '').toLowerCase().startsWith('mac');
}

/**
 * Return the shortcut the manifest suggests for this system.
 * @returns {string}
 */
export function suggestedShortcut () {
  return isMac() ? '⌘E' : 'Ctrl+E';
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

  return { shortcut: toggle?.shortcut ?? '', usedAt: stored.shortcutUsedAt ?? 0, noticeHidden: Boolean(stored.shortcutNoticeHidden) };
}

/**
 * Open the browser page where the user assigns extension shortcuts; extensions cannot set them in code.
 * @returns {Promise<void>}
 */
export async function openShortcutSettings () {
  await chrome.tabs.create({ url: SHORTCUTS_URL });
}
