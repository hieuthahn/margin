export const TOGGLE_COMMAND = Object.keys(chrome.runtime.getManifest().commands ?? {})[0] ?? 'toggle-sidebar';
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
 * Write a shortcut the way this system labels keys, so Alt+M reads ⌥M on macOS.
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
 * Tell whether Margin may set its own shortcut, which Firefox allows and Chrome does not.
 * @returns {boolean}
 */
export function canSetShortcut () {
  return typeof globalThis.browser?.commands?.update === 'function';
}

const NAMED_KEYS = Object.freeze({ Comma: 'Comma', Period: 'Period', Space: 'Space', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' });

/**
 * Turn a key press into a manifest shortcut such as Alt+M, or '' while only modifiers are down or none is held.
 * @param {KeyboardEvent} event
 * @returns {string}
 */
export function comboFromKeyEvent (event) {
  const key = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3)
    : /^Digit\d$/.test(event.code) ? event.code.slice(5)
      : /^F([1-9]|1[0-2])$/.test(event.code) ? event.code
        : NAMED_KEYS[event.code];
  const modifiers = [
    event.metaKey && 'Command',
    event.ctrlKey && (isMac() ? 'MacCtrl' : 'Ctrl'),
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
  ].filter(Boolean);
  const held = modifiers.some((modifier) => modifier !== 'Shift');

  return key && (held || /^F\d/.test(key)) ? [...modifiers, key].join('+') : '';
}

/**
 * Assign the toggle shortcut where the browser allows it, and teach the new key until it fires.
 * @param {string} combo
 * @returns {Promise<void>}
 */
export async function setShortcut (combo) {
  await globalThis.browser.commands.update({ name: TOGGLE_COMMAND, shortcut: combo });
  await chrome.storage.local.remove(['shortcutUsedAt', 'shortcutNoticeHidden']);
}

/**
 * Open where the user assigns the shortcut: Margin's own recorder in Firefox, the browser's page elsewhere.
 * @returns {Promise<void>}
 */
export async function openShortcutSettings () {
  if (canSetShortcut()) {
    await chrome.tabs.create({ url: chrome.runtime.getURL('options.html#shortcut') });

    return;
  }
  if (globalThis.browser?.commands?.openShortcutSettings) {
    await globalThis.browser.commands.openShortcutSettings();

    return;
  }
  await chrome.tabs.create({ url: SHORTCUTS_URL });
}
