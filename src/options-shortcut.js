import { currentLocale, t } from './i18n.js';
import { canSetShortcut, comboFromKeyEvent, formatShortcut, isMac, openShortcutSettings, readShortcut, setShortcut, suggestedShortcut } from './shortcut.js';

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
  steps.hidden = Boolean(shortcut) || canSetShortcut();
  steps.replaceChildren(...['shortcut.step1', 'shortcut.step2', 'shortcut.step3'].map((step) => {
    const item = document.createElement('li');
    item.textContent = t(step, { example: isMac() ? '⌥⌘E' : 'Ctrl+Shift+E' });

    return item;
  }));
}

/**
 * Wait for the next key combination and assign it as the toggle shortcut; Escape cancels.
 */
function recordShortcut () {
  const key = document.getElementById('shortcut-key');
  const hint = document.getElementById('shortcut-status');
  key.textContent = t('shortcut.recording');
  key.classList.add('is-recording');
  hint.textContent = t('shortcut.recordHint');
  const onKey = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      stop();
      renderShortcut();

      return;
    }
    const combo = comboFromKeyEvent(event);
    if (!combo) {
      return;
    }
    stop();
    try {
      await setShortcut(combo);
      await renderShortcut();
      hint.textContent = t('shortcut.saved', { key: formatShortcut(combo) });
    } catch {
      await renderShortcut();
      hint.textContent = t('shortcut.rejected', { key: formatShortcut(combo) });
    }
  };
  const stop = () => {
    key.classList.remove('is-recording');
    document.removeEventListener('keydown', onKey, true);
  };
  document.addEventListener('keydown', onKey, true);
}

/**
 * Show the shortcut row now and on return to the page, and record a new key in Firefox.
 */
export function mountShortcutRow () {
  renderShortcut();
  document.getElementById('change-shortcut').addEventListener('click', () => (canSetShortcut() ? recordShortcut() : openShortcutSettings()));
  if (location.hash === '#shortcut' && canSetShortcut()) {
    document.getElementById('shortcut-key').scrollIntoView({ block: 'center' });
    recordShortcut();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      renderShortcut();
    }
  });
}
