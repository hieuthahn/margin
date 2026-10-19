import { currentLocale, t } from './i18n.js';
import { isMac, openShortcutSettings, readShortcut, suggestedShortcut } from './shortcut.js';

/**
 * Show the toggle shortcut, whether it ever fired, and how to set one when the browser left it empty.
 * @returns {Promise<void>}
 */
export async function renderShortcut () {
  const { shortcut, usedAt } = await readShortcut();
  const key = document.getElementById('shortcut-key');
  key.textContent = shortcut || t('options.shortcutNone');
  key.classList.toggle('is-missing', !shortcut);
  document.getElementById('shortcut-status').textContent = !shortcut
    ? t('shortcut.missingBody', { key: suggestedShortcut() })
    : usedAt ? t('options.shortcutWorks', { date: new Date(usedAt).toLocaleString(currentLocale()) }) : t('shortcut.tryBody', { key: shortcut });
  document.getElementById('change-shortcut').textContent = t(shortcut ? 'shortcut.change' : 'shortcut.set');
  const steps = document.getElementById('shortcut-steps');
  steps.hidden = Boolean(shortcut);
  steps.replaceChildren(...['shortcut.step1', 'shortcut.step2', 'shortcut.step3'].map((step) => {
    const item = document.createElement('li');
    item.textContent = t(step, { example: isMac() ? '⌥⌘E' : 'Ctrl+Shift+E' });

    return item;
  }));
}

/**
 * Show the shortcut row now and whenever the page comes back into view, and wire its change button.
 */
export function mountShortcutRow () {
  renderShortcut();
  document.getElementById('change-shortcut').addEventListener('click', () => openShortcutSettings());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      renderShortcut();
    }
  });
}
