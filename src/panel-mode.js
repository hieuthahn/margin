import { returnChat } from './chat-return.js';
import { t } from './i18n.js';
import { createDropdown } from './dropdown.js';
import { boundTab, embedded, postToHost, sidePanel } from './panel-dom.js';
import { sourceTabId } from './source-tab.js';
import { canHostOverlay } from './overlay-hosts.js';
import { hostsOverlay } from './platform.js';
import { readShortcut } from './shortcut.js';

const LAYOUT_ICON = '<svg class="dd-glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path class="glyph-sidebar" d="M15 4v16"/><rect class="glyph-floating" x="12" y="12" width="6" height="4" rx="1" fill="currentColor"/></svg>';
const MODE_ICONS = Object.freeze({
  push: '<svg class="dd-opt-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/></svg>',
  overlay: '<svg class="dd-opt-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><rect x="12" y="12" width="6" height="4" rx="1" fill="currentColor"/></svg>',
  newTab: '<svg class="dd-opt-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
});
const firefoxSidebar = Boolean(chrome.runtime.getManifest().sidebar_action);
const modeOf = (stored) => (stored === 'push' ? 'push' : 'overlay');
let storedMode = 'overlay';
chrome.storage.local.get('sidebarMode').then(({ sidebarMode }) => {
  storedMode = modeOf(sidebarMode);
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.sidebarMode) {
    storedMode = modeOf(changes.sidebarMode.newValue);
  }
});

/**
 * Bind the browser's side panel to this tab and open it; the call must run inside the click that asked for it.
 * @param {number} tabId
 * @returns {Promise<void>}
 */
async function openSidePanel (tabId) {
  await chrome.sidePanel.setOptions({ tabId, path: `panel.html?tab=${tabId}`, enabled: true });
  await chrome.sidePanel.open({ tabId });
}

/**
 * Start Firefox's sidebar inside the key gesture before looking up the chat tab.
 * @returns {Promise<void>}
 */
export async function returnToNativePanel () {
  let firefoxOpen;
  if (storedMode === 'push' && firefoxSidebar) {
    const { sidebarAction } = globalThis.browser;
    sidebarAction.setPanel({ tabId: sourceTabId, panel: `panel.html?tab=${sourceTabId}` }).catch(() => {});
    firefoxOpen = sidebarAction.open().then(() => true, () => false);
  }
  const chat = await chrome.tabs.getCurrent();
  await returnChat(chat.id, sourceTabId, {
    sidebar: storedMode === 'push',
    prepare: (source) => chrome.runtime.sendMessage({ type: 'opening-side-panel', sourceWindowId: source.windowId }).catch(() => {}),
    openNative: async (source) => firefoxOpen ?? (Boolean(chrome.sidePanel) && openSidePanel(source.id).then(() => true)),
    openOverlay: (tabId) => chrome.runtime.sendMessage({ type: 'show-overlay', tabId }),
  }).catch((error) => console.error('return to source failed', error));
}

/**
 * Add the display mode switcher to the left of the close button.
 * @returns {Promise<void>}
 */
export async function mountModeSwitcher () {
  const { shortcut } = firefoxSidebar && embedded ? await readShortcut().catch(() => ({ shortcut: '' })) : { shortcut: '' };
  const switcher = createDropdown({
    options: [
      { value: 'push', label: t('mode.sidebar'), icon: MODE_ICONS.push, hint: shortcut && t('mode.pressKey', { key: shortcut }) },
      { value: 'overlay', label: t('mode.floating'), icon: MODE_ICONS.overlay },
      { value: 'new-tab', label: t('mode.newTab'), icon: MODE_ICONS.newTab, action: true, divided: true },
    ],
    value: modeOf(undefined),
    label: t('mode.label'),
    id: 'mode-switch',
    icon: LAYOUT_ICON,
  });
  document.getElementById('mode-slot').replaceWith(switcher);
  const show = (mode) => {
    switcher.value = mode;
    switcher.dataset.mode = mode;
  };
  const { sidebarMode } = await chrome.storage.local.get('sidebarMode');
  show(modeOf(sidebarMode));
  let sourceHostsOverlay = false;
  if (firefoxSidebar && sidePanel) {
    chrome.tabs.get(boundTab).then((tab) => {
      sourceHostsOverlay = canHostOverlay(tab.url) && hostsOverlay();
    }, () => {});
  }
  Object.assign(switcher.querySelector('.dd-trigger'), { title: t('mode.label') }).dataset.tipText = '';
  switcher.addEventListener('change', async () => {
    const mode = switcher.value;
    show(mode);
    if (firefoxSidebar && mode === 'overlay' && sidePanel && sourceHostsOverlay) {
      chrome.runtime.sendMessage({ type: 'show-overlay', tabId: boundTab }).catch(() => {});
      globalThis.browser.sidebarAction.close().catch((error) => console.error('sidebar close failed', error));
    }
    await chrome.storage.local.set({ sidebarMode: mode });
    if (mode === 'push' && embedded && firefoxSidebar) {
      postToHost({ type: 'margin:close' });
    } else if (mode === 'push' && embedded && chrome.sidePanel?.open) {
      try {
        chrome.runtime.sendMessage({ type: 'opening-side-panel' }).catch(() => {});
        await openSidePanel(boundTab);
        postToHost({ type: 'margin:close' });
      } catch (error) {
        console.error('side panel failed to open', error);
        show('overlay');
        await chrome.storage.local.set({ sidebarMode: 'overlay' });
      }
    } else if (mode === 'overlay' && sidePanel && !firefoxSidebar && await chrome.runtime.sendMessage({ type: 'show-overlay', tabId: boundTab }).catch(() => false)) {
      window.close();
    }
  });
  switcher.addEventListener('action', async () => {
    const sent = chrome.runtime.sendMessage({ type: 'open-in-tab', tabId: boundTab ?? 0 }).catch(() => {});
    if (sidePanel && firefoxSidebar) {
      globalThis.browser.sidebarAction.close().catch((error) => console.error('sidebar close failed', error));
    }
    await sent;
    if (sidePanel && !firefoxSidebar) {
      window.close();
    }
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.sidebarMode) {
      show(modeOf(changes.sidebarMode.newValue));
    }
  });
}
