import { t } from './i18n.js';
import { createDropdown } from './dropdown.js';
import { boundTab, embedded, postToHost, sidePanel } from './panel-dom.js';

const LAYOUT_ICON = '<svg class="dd-glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path class="glyph-sidebar" d="M15 4v16"/><rect class="glyph-floating" x="12" y="12" width="6" height="4" rx="1" fill="currentColor"/></svg>';
const modeOf = (stored) => (stored === 'push' ? 'push' : 'overlay');

/**
 * Bind the browser's side panel to this tab and open it; the call must run inside the click that asked for it.
 * @returns {Promise<void>}
 */
async function openSidePanel () {
  await chrome.sidePanel.setOptions({ tabId: boundTab, path: `panel.html?tab=${boundTab}`, enabled: true });
  await chrome.sidePanel.open({ tabId: boundTab });
}

/**
 * Add the display mode switcher to the left of the close button.
 * @returns {Promise<void>}
 */
export async function mountModeSwitcher () {
  const { sidebarMode } = await chrome.storage.local.get('sidebarMode');
  const switcher = createDropdown({
    options: [
      { value: 'push', label: t('mode.sidebar') },
      { value: 'overlay', label: t('mode.floating') },
      { value: 'new-tab', label: t('mode.newTab'), action: true, divided: true },
    ],
    value: modeOf(sidebarMode),
    label: t('mode.label'),
    id: 'mode-switch',
    icon: LAYOUT_ICON,
  });
  const show = (mode) => {
    switcher.value = mode;
    switcher.dataset.mode = mode;
  };
  show(modeOf(sidebarMode));
  Object.assign(switcher.querySelector('.dd-trigger'), { title: t('mode.label') }).dataset.tipText = '';
  switcher.addEventListener('change', async () => {
    const mode = switcher.value;
    show(mode);
    await chrome.storage.local.set({ sidebarMode: mode });
    if (mode === 'push' && embedded && chrome.sidePanel?.open) {
      try {
        await openSidePanel();
        postToHost({ type: 'margin:close' });
      } catch (error) {
        console.error('side panel failed to open', error);
        show('overlay');
        await chrome.storage.local.set({ sidebarMode: 'overlay' });
      }
    } else if (mode === 'overlay' && sidePanel && await chrome.runtime.sendMessage({ type: 'show-overlay', tabId: boundTab }).catch(() => false)) {
      window.close();
    }
  });
  switcher.addEventListener('action', async () => {
    await chrome.runtime.sendMessage({ type: 'open-in-tab', tabId: boundTab ?? 0 }).catch(() => {});
    if (sidePanel) {
      window.close();
    }
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.sidebarMode) {
      show(modeOf(changes.sidebarMode.newValue));
    }
  });
  document.getElementById('close-panel').before(switcher);
}
