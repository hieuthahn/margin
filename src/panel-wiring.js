import { anchorAbove, composer, contextItems, emptyHint, contextList, embedded, fileInput, historyView, jumpButton, loadMarkdown, micButton, moreChip, onboardRoot, onHostMessage, PAGE_CHIP_ID, postToHost, queue, queueList, replyRecords, slashMenu, STICKY_THRESHOLD_PX, tabPanel, thread, tipsPill, toolsChip, toolsPop, toolTips } from './panel-dom.js';
import { connectToBackground, followBottom, isOnboardingLocked, renderQueue, resumeConversation, runExclusive, steerNow, stopAll, syncConversation, submitText, trackPendingSubmit, updateSendState } from './panel-session.js';
import { appendToComposer, runUserAction } from './panel-user-actions.js';
import { seekVideo } from './timestamps.js';
import { errorDetail, showError } from './panel-errors.js';
import { t } from './i18n.js';
import { addFiles, claimContext, closeMenu, pickMenu, renderContext, toggleDictation, updateMenu } from './panel-composer.js';
import { refreshBar, refreshSkills, runSkill, supportedEffort, switchWebhook } from './panel-bar.js';
import { installPresets } from './panel-presets.js';
import { reducedMotion } from './panel-tray.js';
import { installAttachmentPreview } from './attachments.js';
import { saveChange } from './panel-persist.js';
import { trackTick } from './task-undo.js';
import { isClaiming, reclaimOnShow } from './panel-claim.js';
import { selectionItem } from './context-items.js';
import { collapseTips, renderRoleAsk, renderShortcutNotice, renderToolTips } from './panel-notices.js';
import { loadCliModels, loadSettings, saveModelOverride, saveSettings } from './settings.js';
import { isNativeProvider, modelEfforts, resolveEffort } from './providers.js';
import { loadBrowserTools, saveBrowserTools } from './browser-tools.js';
import { recommendedTool } from './tool-recommendations.js';
import { loadMcpServers, saveMcpServers } from './mcp-tools.js';
import { showView } from './panel-history.js';
import { state } from './panel-state.js';
import { renderUsage, wireUsagePop } from './panel-usage.js';

/**
 * Wire the thread, queue, quick tasks, slash menu, context chips and file drops.
 */
export function wireThreadAndComposer () {
  if (embedded) {
    window.addEventListener('message', (event) => {
      if (event.source === window.parent && event.data?.type === 'margin:opened') {
        reclaimOnShow();
      }
      if (event.source === window.parent && event.data?.type === 'margin:opened' && historyView.hidden) {
        if (isOnboardingLocked()) {
          onboardRoot.querySelector('input, button, a')?.focus({ preventScroll: true });
        } else {
          state.promptInput.focus();
        }
      }
    });
  }
  document.documentElement.classList.toggle('tab-panel', tabPanel);
  if (!embedded && !tabPanel) {
    connectToBackground();
  }
  resumeConversation();
  updateSendState();
  state.promptInput.focus();
  (globalThis.requestIdleCallback ?? setTimeout)(() => loadMarkdown());
  let heightWhenReleased = 0;
  const overflows = () => thread.scrollHeight > thread.clientHeight;
  const releaseBottom = () => {
    if (!overflows()) {
      return;
    }
    state.stickToBottom = false;
    jumpButton.classList.add('visible');
    heightWhenReleased = thread.scrollHeight;
  };
  let fitCheckQueued = false;
  const hideJumpWhenAllFits = () => {
    if (fitCheckQueued || !jumpButton.classList.contains('visible')) {
      return;
    }
    fitCheckQueued = true;
    requestAnimationFrame(() => {
      fitCheckQueued = false;
      const shrankToBottom = thread.scrollHeight < heightWhenReleased && thread.scrollHeight - thread.scrollTop - thread.clientHeight < 1;
      heightWhenReleased = thread.scrollHeight;
      if (thread.clientHeight > 0 && (!overflows() || shrankToBottom)) {
        state.stickToBottom = true;
        jumpButton.classList.remove('visible');
      }
    });
  };
  new MutationObserver(hideJumpWhenAllFits).observe(thread, { childList: true, subtree: true, characterData: true });
  new ResizeObserver(hideJumpWhenAllFits).observe(thread);
  let lastScrollTop = thread.scrollTop;
  let touchY = 0;
  thread.addEventListener('scroll', () => {
    const distance = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
    if (distance >= STICKY_THRESHOLD_PX) {
      releaseBottom();
    } else if (thread.scrollTop > lastScrollTop) {
      state.stickToBottom = true;
      jumpButton.classList.remove('visible');
    }
    lastScrollTop = thread.scrollTop;
  }, { passive: true });
  // Scroll events land a frame late, after streamed tokens already pulled the view back down.
  thread.addEventListener('wheel', (event) => {
    if (event.deltaY < 0) {
      releaseBottom();
    }
  }, { passive: true });
  thread.addEventListener('touchstart', (event) => {
    touchY = event.touches[0].clientY;
  }, { passive: true });
  thread.addEventListener('touchmove', (event) => {
    if (event.touches[0].clientY > touchY) {
      releaseBottom();
    }
  }, { passive: true });
  thread.addEventListener('pointerdown', (event) => {
    if (event.target === thread && event.offsetX >= thread.clientWidth) {
      releaseBottom();
    }
  });
  thread.addEventListener('keydown', (event) => {
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) {
      releaseBottom();
    }
  });
  new ResizeObserver(followBottom).observe(thread);
  new MutationObserver(followBottom).observe(thread, { childList: true, subtree: true, characterData: true });
  thread.addEventListener('click', (event) => {
    const codeExpand = event.target.closest('.code-expand');
    if (codeExpand) {
      loadMarkdown().then(({ toggleCodeBlock }) => toggleCodeBlock(codeExpand));

      return;
    }
    const diagramToggle = event.target.closest('.diagram-toggle');
    if (diagramToggle) {
      loadMarkdown().then(({ toggleDiagramCode }) => toggleDiagramCode(diagramToggle));

      return;
    }
    const codeCopy = event.target.closest('.code-copy');
    if (codeCopy) {
      loadMarkdown().then(({ copyCodeBlock }) => copyCodeBlock(codeCopy));

      return;
    }
    const followUp = event.target.closest('.quick-action, .suggestion');
    if (followUp && isClaiming()) {
      appendToComposer(followUp.dataset.prompt);
      updateSendState();
      state.promptInput.focus();

      return;
    }
    if (followUp) {
      submitText(followUp.dataset.prompt);

      return;
    }
    const userAction = event.target.closest('[data-user-action]');
    if (userAction) {
      runUserAction(userAction);

      return;
    }
    const timestamp = event.target.closest('.timestamp');
    if (timestamp && state.conversation?.url) {
      const seek = (card) => seekVideo(state.conversation.url, Number(timestamp.dataset.seconds)).then(() => card?.remove(), (error) => {
        showError(t('chat.timestampFailed', { time: timestamp.textContent }), { detail: errorDetail(error), retry: seek });
      });
      seek();
    }
  });
  jumpButton.addEventListener('click', () => {
    state.stickToBottom = true;
    thread.scrollTo({ top: thread.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
  });
  queueList.addEventListener('click', (event) => {
    const row = event.target.closest('.queued');
    if (!row) {
      return;
    }
    const [entry] = queue.splice(Number(row.dataset.index), 1);
    const { text, items } = entry;
    renderQueue();
    if (event.target.closest('.queued-now')) {
      steerNow(entry);
    } else if (event.target.closest('.queued-edit')) {
      contextItems.push(...items);
      renderContext();
      state.promptInput.value = text;
      updateSendState();
      state.promptInput.focus();
    }
  });
  installPresets((skill) => runExclusive(() => runSkill(skill)));
  // Firefox still moves focus on mousedown after a cancelled pointerdown, and the prompt's blur would close the menu before the click lands.
  for (const type of ['pointerdown', 'mousedown']) {
    slashMenu.addEventListener(type, (event) => event.preventDefault());
  }
  slashMenu.addEventListener('click', (event) => {
    const option = event.target.closest('.dd-opt');
    if (option) {
      pickMenu(Number(option.dataset.index));
    }
  });
  installAttachmentPreview(contextList, thread);
  contextList.addEventListener('click', (event) => {
    const chip = event.target.closest('.context-remove, .context-include')?.closest('.context-chip');
    if (chip?.dataset.id === PAGE_CHIP_ID) {
      state.pageExcluded = !state.pageExcluded;
      if (!state.pageExcluded) {
        postToHost({ type: 'margin:selection-request' });
      }
      renderContext();
      state.promptInput.focus();
    } else if (chip) {
      contextItems.splice(contextItems.findIndex((item) => item.id === chip.dataset.id), 1);
      renderContext();
      state.promptInput.focus();
    }
  });
  document.getElementById('attach').addEventListener('click', () => fileInput.click());
  composer.addEventListener('pointerdown', (event) => {
    if (isOnboardingLocked() || state.promptInput.element.contains(event.target) || event.target.closest('button, input, a, .dd, .context-chip, .slash-menu, [popover]')) {
      return;
    }
    event.preventDefault();
    state.promptInput.focus();
  });
  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  });
  composer.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      composer.classList.add('is-dropping');
    }
  });
  composer.addEventListener('dragleave', () => composer.classList.remove('is-dropping'));
  composer.addEventListener('drop', (event) => {
    composer.classList.remove('is-dropping');
    if (event.dataTransfer?.files.length) {
      event.preventDefault();
      addFiles(event.dataTransfer.files);
    }
  });
  thread.addEventListener('change', async (event) => {
    const box = event.target.closest('.task-check');
    const reply = box?.closest('.message.assistant');
    const record = reply && replyRecords.get(reply);
    const conversation = state.conversation;
    if (!record || !conversation || state.readOnly || !conversation.messages.includes(record)) {
      return;
    }
    const index = [...reply.querySelectorAll('.task-check')].indexOf(box);
    const { toggleTask } = await loadMarkdown();
    const text = toggleTask(record.text, index, box.checked, reply.querySelectorAll('.task-check').length);
    if (text !== null) {
      const { checked } = box;
      const count = reply.querySelectorAll('.task-check').length;
      let restore = null;
      await saveChange(conversation, () => {
        const tick = trackTick(record, index, !checked);
        record.text = text;

        return Object.assign(() => {
          restore = tick.undo((target, ticked) => {
            target.text = toggleTask(target.text, index, ticked, count) ?? target.text;
          });
        }, { settle: tick.settle });
      }, () => {
        if (restore !== null && box.checked === checked) {
          box.checked = restore;
        }
      });
    }
  });
}

/**
 * Wire the chat bar pickers, tool tips, tools popover, microphone and send.
 */
export function wireBarAndTools () {
  onHostMessage('margin:selection', ({ text, url }) => {
    if (typeof text !== 'string') {
      return;
    }
    if (state.pageExcluded) {
      postToHost({ type: 'margin:selection-skipped' });

      return;
    }
    const item = selectionItem(text, String(url ?? ''));
    const index = contextItems.findIndex((existing) => existing.kind === 'selection');
    if (index === -1) {
      contextItems.push(item);
    } else {
      contextItems.splice(index, 1, item);
    }
    renderContext();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' || area === 'local') {
      syncConversation(area === 'local' ? changes.conversations : undefined).catch(() => {});
    }
    if (area !== 'local') {
      return;
    }
    if (changes.skills || changes.role || (changes.skillPins && JSON.stringify(changes.skillPins.newValue ?? {}) !== JSON.stringify(state.skillPins ?? {}))) {
      refreshSkills().then(refreshBar);
    } else if (['providers', 'providerChain', 'taskModels', 'browserTools', 'webhookTools', 'mcpServers', 'allowActions', 'modelOverride', 'cliModels', 'modelVersions', 'barExpanded'].some((key) => changes[key])) {
      refreshBar();
    } else if (['accountOrder', 'accountsOff', 'providerKeys'].some((key) => changes[key])) {
      renderUsage();
    }
    if (changes.browserTools || changes.toolTipsHidden || changes.firstAnswerAt) {
      renderToolTips();
    }
    if (['providers', 'providerChain', 'providerMode', 'language', 'cliModels'].some((key) => changes[key])) {
      state.onboarding.refresh();
    }
    if (changes.role || changes.firstAnswerAt) {
      renderRoleAsk();
    }
    if (changes.shortcutUsedAt || changes.shortcutNoticeHidden) {
      renderShortcutNotice();
    }
  });
  state.modelPicker.addEventListener('pick', (event) => {
    if (event.detail === 'auto' && !state.modelOverride) {
      saveModelOverride(null);
    }
  });
  state.modelPicker.addEventListener('change', async () => {
    if (state.modelPicker.value === 'auto') {
      await saveModelOverride(null);

      return;
    }
    const [provider, ...rest] = state.modelPicker.value.split('|');
    const model = rest.join('|');
    const [settings, models] = await Promise.all([loadSettings(), loadCliModels()]);
    const wanted = settings.taskModels.chat[provider]?.effort;
    const apiEfforts = isNativeProvider(provider) ? [] : modelEfforts(settings.providers.find((item) => item.id === provider), model);
    const effort = isNativeProvider(provider) ? supportedEffort(models[provider].find((item) => item.id === model), wanted ?? 'low') : resolveEffort(apiEfforts, wanted);
    await saveModelOverride({ provider, model, ...(effort ? { effort } : {}) });
  });
  moreChip.addEventListener('click', () => {
    chrome.storage.local.set({ barExpanded: moreChip.getAttribute('aria-expanded') !== 'true' });
  });
  state.effortPicker.addEventListener('change', async () => {
    if (state.modelOverride) {
      await saveModelOverride({ ...state.modelOverride, effort: state.effortPicker.value });
    }
  });
  tipsPill.addEventListener('click', () => {
    state.tipsAnchorTop = emptyHint.getBoundingClientRect().top;
    state.expandTipsNext = true;
    chrome.storage.local.set({ toolTipsHidden: false });
  });
  toolTips.addEventListener('click', async (event) => {
    const need = event.target.closest('[data-tip-need]');
    const add = event.target.closest('[data-tip-tool]');
    const feature = event.target.closest('[data-tip-feature]');
    if (feature?.dataset.tipFeature === 'attach') {
      fileInput.click();
    } else if (feature?.dataset.tipFeature === 'mention') {
      state.promptInput.setText('@');
      state.promptInput.focus();
      updateSendState();
      updateMenu();
    } else if (need) {
      state.tipNeed = need.dataset.tipNeed;
      renderToolTips();
    } else if (add) {
      const tools = await loadBrowserTools();
      const tool = recommendedTool(add.dataset.tipTool);
      if (!tools.some((item) => item.name === tool.name)) {
        await saveBrowserTools([...tools, tool]);
      }
    } else if (event.target.closest('.tips-hide')) {
      await collapseTips();
    }
  });
  wireUsagePop();
  anchorAbove(toolsPop, toolsChip);
  toolsPop.addEventListener('change', async (event) => {
    if (event.target.dataset.allowActions !== undefined) {
      await saveSettings({ allowActions: event.target.checked });

      return;
    }
    if (event.target.dataset.mcpId !== undefined) {
      const servers = await loadMcpServers();
      const server = servers.find((item) => item.id === event.target.dataset.mcpId);
      if (server) {
        server.enabled = event.target.checked;
        await saveMcpServers(servers);
      }

      return;
    }
    if (event.target.dataset.webhookId !== undefined) {
      await switchWebhook(event.target);

      return;
    }
    const tools = await loadBrowserTools();
    const tool = tools.find((item) => item.id === event.target.dataset.toolId);
    if (tool) {
      tool.enabled = event.target.checked;
      await saveBrowserTools(tools);
    }
  });
  toolsPop.addEventListener('click', (event) => {
    if (event.target.closest('.tools-manage')) {
      toolsPop.hidePopover();
      showView('settings', 'tools');
    }
  });
  micButton.hidden = !(globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition);
  micButton.addEventListener('click', toggleDictation);
  let submitNow = false;
  composer.addEventListener('keydown', (event) => {
    submitNow = event.key === 'Enter' && (event.metaKey || event.ctrlKey);
    setTimeout(() => {
      submitNow = false;
    });
  }, { capture: true });
  document.getElementById('steer-hint').textContent = t('composer.steerHint', { key: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘↵' : 'Ctrl+↵' });
  let pendingSubmit = Promise.resolve();
  composer.addEventListener('submit', (event) => {
    event.preventDefault();
    if (isOnboardingLocked() || isClaiming()) {
      return;
    }
    const now = submitNow;
    submitNow = false;
    const question = state.promptInput.value.trim();
    const claim = claimContext();
    if (!question && !claim.hasUsable) {
      stopAll();

      return;
    }
    const epoch = state.submitEpoch ?? 0;
    const forgetSubmit = trackPendingSubmit(question, claim);
    state.promptInput.setText('');
    closeMenu();
    updateSendState();
    pendingSubmit = pendingSubmit.catch(() => {}).then(async () => {
      if ((state.submitEpoch ?? 0) !== epoch) {
        claim.cancel();

        return;
      }
      const items = await claim.take().finally(forgetSubmit);
      if ((state.submitEpoch ?? 0) !== epoch || (!question && items.length === 0)) {
        return;
      }
      if (state.readOnly) {
        if (question) {
          appendToComposer(question);
        }
        contextItems.push(...items);
        renderContext();

        return;
      }
      const entry = { text: question || t('context.defaultQuestion'), items };
      if (now && state.activeRequest) {
        steerNow(entry);

        return;
      }
      submitText(entry.text, entry.items);
    });
  });
}
