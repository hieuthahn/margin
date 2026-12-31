import './frame-shim.js';
import { applyI18n, initI18n, t } from './i18n.js';
import { TOOL_NEEDS } from './tool-recommendations.js';
import { createComposer } from './composer-editor.js';
import { chatBack, composer, embedded, postToHost, sidePanel, rearmFrameToken, emptyHint, historyToggle, historyView, onboardRoot, optionsButton, roleAsk, settingsFrame, settingsView, shortcutNotice } from './panel-dom.js';
import { closeMenu, handleMenuKey, pasteFiles, updateMenu } from './panel-composer.js';
import { clearQueue, closePanel, syncOnboardingLock, updateSendState } from './panel-session.js';
import { createDropdown } from './dropdown.js';
import { EFFORT_OPTIONS, effortOptions, saveSettings } from './settings.js';
import { openShortcutSettings, refreshToggleShortcut, toggleShortcutMatches } from './shortcut.js';
import { renderRoleAsk, renderShortcutNotice, renderToolTips } from './panel-notices.js';
import { sourceTabId } from './source-tab.js';
import { refreshBar, refreshPageTab, refreshSkills } from './panel-bar.js';
import { mountOnboarding } from './onboarding.js';
import { appendMessage } from './panel-messages.js';
import { keepFocusOverMove } from './panel-focus-keep.js';
import { wireBarAndTools, wireThreadAndComposer } from './panel-wiring.js';
import { resetThread, showView } from './panel-history.js';
import { wireHistoryList } from './panel-history-list.js';
import { installTooltips } from './tooltip.js';
import { syncCliModels } from './llm.js';
import { state } from './panel-state.js';
import { mountModeSwitcher, returnToNativePanel } from './panel-mode.js';
import { mountToolbarDrag } from './panel-drag.js';

await initI18n();
applyI18n();
state.expandTipsNext = false;
state.tipNeed = TOOL_NEEDS[0].id;
state.promptInput = createComposer(document.getElementById('prompt-host'), {
  placeholder: t('composer.placeholder'),
  attributes: { id: 'prompt', role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': 'slash-menu', 'aria-label': t('composer.placeholder') },
  onSubmit: () => composer.requestSubmit(),
  onKeyDown: (event) => handleMenuKey(event),
  onPaste: (event) => pasteFiles(event),
  onInput: () => {
    updateSendState();
    updateMenu();
  },
  onFocus: () => updateMenu(),
  onBlur: () => closeMenu(),
});
state.promptInput.element.setAttribute('aria-expanded', 'false');
state.modelPicker = createDropdown({ options: [], value: 'auto', label: t('bar.model'), id: 'model-picker', emptyText: t('bar.noModel') });
state.effortPicker = createDropdown({ options: effortOptions(EFFORT_OPTIONS), value: 'low', label: t('bar.effort'), id: 'effort-picker' });
document.getElementById('model-slot').append(state.modelPicker);
document.getElementById('effort-slot').append(state.effortPicker);
Object.assign(state.effortPicker.querySelector('.dd-trigger'), { title: t('bar.effortHint') }).dataset.tipText = '';
state.conversation = null;
state.readOnly = false;
state.activeRequest = null;
state.pendingTurn = Promise.resolve();
state.stickToBottom = true;
state.skills = [];
state.roles = [];
state.menu = null;
state.modelOverride = null;
state.recognition = null;
state.pendingRetry = null;
state.pageTab = null;
state.pageExcluded = false;
state.voiceErrorCard = null;
const reportBlurUnlessFocusStays = () => setTimeout(() => {
  if (!document.hasFocus()) {
    postToHost({ type: 'margin:blur' });
  }
}, 0);
if (embedded) {
  window.addEventListener('blur', reportBlurUnlessFocusStays);
}
state.QUICK_ACTIONS = Object.freeze(['shorter', 'detailed', 'checklist']);
state.barExpanded = true;
state.onboardingShown = false;
shortcutNotice.addEventListener('click', (event) => {
  const action = event.target.closest('[data-shortcut-action]')?.dataset.shortcutAction;
  if (action === 'change') {
    openShortcutSettings();
  } else if (action === 'dismiss') {
    chrome.storage.local.set({ shortcutNoticeHidden: true });
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    renderShortcutNotice();
  }
});
roleAsk.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-role]');
  if (chip) {
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    roleAsk.querySelector('.role-save').disabled = !roleAsk.querySelector('[data-role][aria-pressed="true"]');
  } else if (event.target.closest('.role-save')) {
    saveSettings({ role: [...roleAsk.querySelectorAll('[data-role][aria-pressed="true"]')].map((picked) => picked.dataset.role) });
  }
});
window.addEventListener('focus', () => {
  renderShortcutNotice();
  refreshPageTab();
});
chrome.tabs.onActivated.addListener(() => refreshPageTab());
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === sourceTabId) {
    refreshPageTab();
  }
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete' || changeInfo.title) {
    refreshPageTab();
  }
});
state.onboarding = mountOnboarding({
  root: onboardRoot,
  onChange (shown) {
    state.onboardingShown = shown;
    emptyHint.classList.toggle('onboarding', shown);
    syncOnboardingLock();
    renderToolTips();
    renderShortcutNotice();
  },
  onReady () {
    state.onboardingShown = false;
    onboardRoot.hidden = true;
    emptyHint.classList.remove('onboarding');
    syncOnboardingLock();
    state.onboarding.refresh();
    state.promptInput.editor.view.focus();
    appendMessage('meta', t('onboard.ready'));
  },
});
refreshToggleShortcut();
keepFocusOverMove();
wireThreadAndComposer();
wireBarAndTools();
document.addEventListener('keydown', (event) => {
  if (!embedded && !event.repeat && !event.isComposing && !event.defaultPrevented && toggleShortcutMatches(event)) {
    event.preventDefault();
    if (sourceTabId === null) {
      closePanel();
    } else {
      returnToNativePanel();
    }
  } else if (event.key === 'Escape' && (!historyView.hidden || !settingsView.hidden)) {
    showView('chat');
  }
});
document.getElementById('close-panel').addEventListener('click', closePanel);
historyToggle.addEventListener('click', () => {
  showView(historyView.hidden ? 'history' : 'chat');
});
chatBack.addEventListener('click', () => showView('history'));
document.getElementById('history-back').addEventListener('click', () => {
  showView('chat');
});
historyView.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.defaultPrevented) {
    showView('chat');
  }
});
wireHistoryList();
document.getElementById('new-chat').addEventListener('click', () => {
  clearQueue();
  resetThread();
  showView('chat');
});
optionsButton.addEventListener('click', () => showView(settingsView.hidden ? 'settings' : 'chat'));
document.getElementById('settings-back').addEventListener('click', () => showView('chat'));
document.getElementById('settings-tab').addEventListener('click', () => {
  const pane = settingsFrame.contentWindow?.location.hash ?? '';
  chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${pane}`) });
});
window.addEventListener('message', (event) => {
  if (event.source !== settingsFrame.contentWindow) {
    return;
  }
  if (event.data?.type === 'margin:ui-language') {
    rearmFrameToken().then(() => location.reload());
  } else if (event.data?.type === 'margin:close-settings') {
    showView('chat', '', optionsButton);
  } else if (event.data?.type === 'margin:blur' && embedded) {
    reportBlurUnlessFocusStays();
  }
});
if (embedded || sidePanel) {
  await mountModeSwitcher();
}
if (embedded) {
  await mountToolbarDrag();
}
installTooltips();
await refreshSkills();
await refreshBar();
await renderRoleAsk();
await refreshPageTab();
await state.onboarding.refresh();
syncCliModels().catch(() => {});
