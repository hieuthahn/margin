import { createDropdown } from './dropdown.js';
import { t } from './i18n.js';
import { hostsOverlay } from './platform.js';

export function mountAppearance () {
  const sidePicker = createDropdown({ options: [{ value: 'right', label: t('options.sideRight') }, { value: 'left', label: t('options.sideLeft') }], value: 'right', label: t('options.side'), id: 'side' });
  document.getElementById('side-slot').append(sidePicker);
  const modePicker = createDropdown({ options: [{ value: 'push', label: t('options.modePush') }, { value: 'overlay', label: t('options.modeOverlay') }], value: 'overlay', label: t('options.mode'), id: 'mode' });
  document.getElementById('mode-slot').append(modePicker);
  const browserPlacesSidebar = !hostsOverlay();
  sidePicker.hidden = browserPlacesSidebar;
  document.getElementById('mode-field').hidden = browserPlacesSidebar;
  const sideHint = document.getElementById('side-hint');
  sideHint.hidden = !browserPlacesSidebar;
  sideHint.textContent = browserPlacesSidebar ? t('options.sideBrowserHint') : '';
  const themePicker = createDropdown({
    id: 'theme',
    label: t('options.theme'),
    value: 'system',
    options: ['system', 'light', 'dark'].map((value) => ({ value, label: t('options.theme.' + value) })),
  });
  document.getElementById('theme-slot').append(themePicker);
  themePicker.addEventListener('input', () => {
    document.documentElement.dataset.theme = themePicker.value;
  });
  return { sidePicker, modePicker, themePicker };
}
