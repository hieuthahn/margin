import assert from 'node:assert/strict';
import { test } from 'node:test';

const setPlatform = (platform) => Object.defineProperty(globalThis, 'navigator', { value: { platform }, configurable: true });
let commands = [{ name: '_execute_action', shortcut: '' }];

globalThis.chrome = {
  runtime: { getManifest: () => ({ commands: { _execute_action: { suggested_key: { default: 'Alt+M', mac: 'Alt+M' } } } }) },
  commands: { getAll: async () => commands },
  storage: { local: { get: async () => ({}) } },
};
setPlatform('MacIntel');

const { refreshToggleShortcut, toggleShortcutMatches, normalizeShortcut } = await import('../src/shortcut.js');
const press = (code, mods = {}) => ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });

test('before the browser answers, Alt+M still toggles', () => {
  assert.equal(toggleShortcutMatches(press('KeyM', { altKey: true })), true);
});

test('a reassigned shortcut toggles and the old Alt+M no longer does', async () => {
  commands = [{ name: '_execute_action', shortcut: '⌘⇧K' }];
  await refreshToggleShortcut();
  assert.equal(toggleShortcutMatches(press('KeyK', { metaKey: true, shiftKey: true })), true);
  assert.equal(toggleShortcutMatches(press('KeyM', { altKey: true })), false);
});

test('a disabled binding toggles nothing, not even Alt+M', async () => {
  commands = [{ name: '_execute_action', shortcut: '' }];
  await refreshToggleShortcut();
  assert.equal(toggleShortcutMatches(press('KeyM', { altKey: true })), false);
});

test('modifier sets match exactly, so Alt+Shift+M does not fire Alt+M', async () => {
  commands = [{ name: '_execute_action', shortcut: '⌥M' }];
  await refreshToggleShortcut();
  assert.equal(toggleShortcutMatches(press('KeyM', { altKey: true })), true);
  assert.equal(toggleShortcutMatches(press('KeyM', { altKey: true, shiftKey: true })), false);
  assert.equal(toggleShortcutMatches(press('KeyM')), false);
});

test('a failed lookup keeps the last known binding', async () => {
  commands = [{ name: '_execute_action', shortcut: 'Alt+J' }];
  await refreshToggleShortcut();
  const original = chrome.commands.getAll;
  chrome.commands.getAll = async () => {
    throw new Error('unavailable');
  };
  await refreshToggleShortcut();
  chrome.commands.getAll = original;
  assert.equal(toggleShortcutMatches(press('KeyJ', { altKey: true })), true);
});

test('macOS symbols and manifest spellings normalise to one form', () => {
  assert.equal(normalizeShortcut('⌘⇧K'), 'Command+Shift+K');
  assert.equal(normalizeShortcut('Ctrl+Shift+K'), 'Command+Shift+K');
  assert.equal(normalizeShortcut('⌃⌥M'), 'MacCtrl+Alt+M');
  assert.equal(normalizeShortcut('Alt+M'), 'Alt+M');
  assert.equal(normalizeShortcut(''), '');
});

test('special key labels normalise to the key names the manifest uses', () => {
  assert.equal(normalizeShortcut('⌥⇧⇞'), 'Alt+Shift+PageUp');
  assert.equal(normalizeShortcut('⌥⇧⇟'), 'Alt+Shift+PageDown');
  assert.equal(normalizeShortcut('⌥⇧↖'), 'Alt+Shift+Home');
  assert.equal(normalizeShortcut('⌥⇧↘'), 'Alt+Shift+End');
  assert.equal(normalizeShortcut('⌥⇧Del'), 'Alt+Shift+Delete');
  assert.equal(normalizeShortcut('⌥⇧Ins'), 'Alt+Shift+Insert');
  assert.equal(normalizeShortcut('Alt+PageUp'), 'Alt+PageUp');
});

test('a macOS special-key binding fires on its key press', async () => {
  const cases = [['⌥⇧⇞', 'PageUp'], ['⌥⇧⇟', 'PageDown'], ['⌥⇧↖', 'Home'], ['⌥⇧↘', 'End'], ['⌥⇧Del', 'Delete']];

  for (const [shortcut, code] of cases) {
    commands = [{ name: '_execute_action', shortcut }];
    await refreshToggleShortcut();
    assert.equal(toggleShortcutMatches(press(code, { altKey: true, shiftKey: true })), true, shortcut);
  }
});

test('a focus refresh reads macOS function keys and punctuation as whole keys', async () => {
  commands = [{ name: '_execute_action', shortcut: '⌥F10' }];
  await refreshToggleShortcut();
  assert.equal(toggleShortcutMatches(press('F10', { altKey: true })), true);
  commands = [{ name: '_execute_action', shortcut: '⌘,' }];
  await refreshToggleShortcut();
  assert.equal(toggleShortcutMatches(press('Comma', { metaKey: true })), true);
});

test('returning to a visible panel refreshes its shortcut along with the notice', async () => {
  const { readShortcut } = await import('../src/shortcut.js');
  commands = [{ name: '_execute_action', shortcut: '⌥D' }];
  await readShortcut();
  assert.equal(toggleShortcutMatches(press('KeyD', { altKey: true })), true);
  commands = [];
  await readShortcut();
  assert.equal(toggleShortcutMatches(press('KeyD', { altKey: true })), false);
});
