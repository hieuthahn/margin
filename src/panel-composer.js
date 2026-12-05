import { currentLocale, t } from './i18n.js';
import { updateSendState } from './panel-session.js';
import { permissionAction, showError } from './panel-errors.js';
import { CHECK_ICON, contextItems, contextList, faviconFor, GLOBE_ICON, micButton, slashMenu, TAB_ICON } from './panel-dom.js';
import { skillLabel } from './skills.js';
import { hasAllSites, setAllSites } from './permissions.js';
import { buildPageChip } from './panel-bar.js';
import { buildChip, buildMessageContext } from './attachments.js';
import { makeItem, readFileItem } from './context-items.js';
import { readTabMaterial } from './page-context.js';
import { queryWindowTabs } from './source-tab.js';
import { state } from './panel-state.js';

const pendingReads = new WeakMap();
const resolvedItems = new WeakMap();
const claimedItems = new WeakSet();
const activeClaims = new Set();

/**
 * Pick the speech recognition language from the interface language.
 * @returns {string}
 */
export function speechLanguage () {
  return currentLocale() === 'vi' ? 'vi-VN' : navigator.language || 'en-US';
}

/**
 * Start or stop dictation into the composer.
 */
export function toggleDictation () {
  if (state.recognition) {
    state.recognition.stop();

    return;
  }
  const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  const session = new Recognition();
  state.recognition = session;
  session.lang = speechLanguage();
  session.interimResults = true;
  session.continuous = true;
  const base = state.promptInput.value.trimEnd();
  session.addEventListener('result', (event) => {
    const spoken = [...event.results].map((result) => result[0].transcript).join('');
    state.promptInput.value = [base, spoken.trim()].filter(Boolean).join(' ');
    updateSendState();
    state.voiceErrorCard?.remove();
    state.voiceErrorCard = null;
  });
  session.addEventListener('error', (event) => {
    if (event.error !== 'aborted' && event.error !== 'no-speech') {
      const denied = event.error === 'not-allowed' || event.error === 'service-not-allowed';
      const reason = denied ? 'voice.deniedDetail' : event.error === 'network' ? 'voice.networkDetail' : '';
      state.voiceErrorCard = showError(t(denied ? 'voice.denied' : event.error === 'network' ? 'voice.network' : 'voice.failed'), {
        detail: [reason && t(reason), t('error.code', { code: event.error })].filter(Boolean).join('\n\n'),
        retry: () => toggleDictation(),
        ...(denied ? { action: { permission: true, label: t('voice.grant'), run: () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#microphone') }) } } : {}),
      });
    }
  });
  session.addEventListener('end', () => {
    if (state.recognition === session) {
      state.recognition = null;
    }
    micButton.classList.remove('is-listening');
    micButton.setAttribute('aria-pressed', 'false');
    state.promptInput.focus();
  });
  session.start();
  micButton.classList.add('is-listening');
  micButton.setAttribute('aria-pressed', 'true');
}

/**
 * Close the slash and mention list.
 */
export function closeMenu () {
  slashMenu.hidden = true;
  state.menu = null;
  state.promptInput.element.setAttribute('aria-expanded', 'false');
  state.promptInput.element.removeAttribute('aria-activedescendant');
}

/**
 * Highlight one menu option and keep it in view.
 * @param {number} index
 */
export function setMenuActive (index) {
  state.menu.active = (index + state.menu.options.length) % state.menu.options.length;
  for (const [position, option] of [...slashMenu.children].entries()) {
    option.classList.toggle('is-active', position === state.menu.active);
    option.setAttribute('aria-selected', String(position === state.menu.active));
  }
  slashMenu.children[state.menu.active]?.scrollIntoView({ block: 'nearest' });
  state.promptInput.element.setAttribute('aria-activedescendant', `slash-opt-${state.menu.active}`);
}

/**
 * Show menu options, each with a leading token and a label.
 * @param {'slash' | 'mention'} mode
 * @param {Array<{ token: string, label: string, hint?: string, icon?: string, color?: string, added?: boolean, pick: () => void }>} options icon is a favicon URL, color a tab group color
 */
export function showMenu (mode, options) {
  if (options.length === 0) {
    closeMenu();

    return;
  }
  state.menu = { mode, options, active: 0 };
  slashMenu.replaceChildren(...options.map((entry, index) => {
    const option = document.createElement('div');
    option.className = 'dd-opt';
    option.id = `slash-opt-${index}`;
    option.setAttribute('role', 'option');
    option.dataset.index = String(index);
    option.innerHTML = '<span class="slash-command"></span><span class="dd-opt-text"><span class="dd-opt-label"></span><span class="dd-opt-hint"></span></span>';
    option.querySelector('.slash-command').textContent = entry.token;
    if (mode === 'mention') {
      option.querySelector('.slash-command').replaceWith(buildMentionIcon(entry));
      if (entry.added) {
        option.classList.add('is-added');
        option.insertAdjacentHTML('beforeend', `<span class="mention-added" aria-hidden="true">${CHECK_ICON}</span>`);
      }
    } else {
      option.title = entry.token;
    }
    option.querySelector('.dd-opt-label').textContent = entry.label;
    option.querySelector('.dd-opt-hint').textContent = entry.hint ?? '';

    return option;
  }));
  slashMenu.hidden = false;
  state.promptInput.element.setAttribute('aria-expanded', 'true');
  setMenuActive(0);
}

/**
 * Build the site favicon, or the group color badge, shown beside a mention option.
 * @param {{ icon?: string, color?: string }} entry
 * @returns {HTMLElement}
 */
export function buildMentionIcon ({ icon, color }) {
  const holder = document.createElement('span');
  holder.className = 'mention-icon';
  if (color) {
    holder.classList.add('is-group');
    holder.dataset.color = color;
    holder.innerHTML = TAB_ICON;

    return holder;
  }
  holder.innerHTML = GLOBE_ICON;
  if (icon) {
    const image = document.createElement('img');
    image.alt = '';
    image.src = icon;
    image.addEventListener('load', () => holder.replaceChildren(image));
  }

  return holder;
}

/**
 * Return the @word being typed right before the caret, if any.
 * @returns {{ length: number, query: string } | null}
 */
export function mentionAtCaret () {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(state.promptInput.textBeforeCaret());

  return match ? { length: match[1].length + 1, query: match[1].toLowerCase() } : null;
}

/**
 * Remove the typed @word from the composer.
 * @param {number} length
 */
export function dropMentionToken (length) {
  state.promptInput.deleteBeforeCaret(length);
  updateSendState();
}

/**
 * Offer the enabled skills after a leading slash, or the open tabs and tab groups after an @.
 */
export async function updateMenu () {
  const slash = /^\/(\S*)$/.exec(state.promptInput.text);
  if (slash) {
    const query = slash[1].toLowerCase();
    showMenu('slash', state.skills
      .filter((skill) => skill.enabled && (skill.slash.startsWith(query) || skillLabel(skill).toLowerCase().includes(query)))
      .map((skill) => ({ token: `/${skill.slash}`, label: skillLabel(skill), pick: () => {
        state.promptInput.setText(`/${skill.slash} `);
        updateSendState();
      } })));

    return;
  }
  const mention = mentionAtCaret();
  if (!mention) {
    closeMenu();

    return;
  }
  const { tabs, groups, hidden } = await listMentionTargets();
  const current = mentionAtCaret();
  if (!current || current.query !== mention.query) {
    return;
  }
  const matches = (text) => text.toLowerCase().includes(mention.query);
  const attached = new Set(contextItems.filter((item) => item.kind === 'tab').map((item) => item.url));
  const addedHint = (count, total, hint) => (count === 0 ? hint : count === total ? `${t('mention.added')} · ${hint}` : `${t('mention.addedSome', { n: count, total })} · ${hint}`);
  const pickTabs = (picked) => () => {
    dropMentionToken(mention.length);
    if (picked.every((tab) => attached.has(tab.url))) {
      removeContextWhere((item) => item.kind === 'tab' && picked.some((tab) => tab.url === item.url));

      return;
    }
    for (const tab of picked.filter((tab) => !attached.has(tab.url))) {
      addTabItem(tab);
    }
  };
  showMenu('mention', [
    ...groups.filter((group) => matches(group.title)).map((group) => {
      const count = group.tabs.filter((tab) => attached.has(tab.url)).length;

      return { token: '@', label: group.title, hint: addedHint(count, group.tabs.length, t('mention.group', { n: group.tabs.length })), color: group.color, added: count === group.tabs.length, pick: pickTabs(group.tabs) };
    }),
    ...tabs.filter((tab) => matches(`${tab.title} ${tab.url}`)).map((tab) => ({ token: '@', label: tab.title || tab.url, hint: addedHint(attached.has(tab.url) ? 1 : 0, 1, new URL(tab.url).host), icon: faviconFor(tab.url, tab.favIconUrl), added: attached.has(tab.url), pick: pickTabs([tab]) })),
  ].slice(0, 30).concat(hidden ? [{ token: '@', label: t('permission.allowAllSites'), hint: t('mention.hiddenTabs', { n: hidden }), pick: () => {
    dropMentionToken(mention.length);
    setAllSites(true).catch(() => false);
  } }] : []));
}

/**
 * Run the highlighted or clicked menu option.
 * @param {number} index
 */
export function pickMenu (index) {
  const entry = state.menu?.options[index];
  if (!entry) {
    return;
  }
  closeMenu();
  entry.pick();
  state.promptInput.focus();
}

/**
 * List the web tabs of this window and its tab groups for @ mentions.
 * Hidden and sleeping tabs are left out, since Margin cannot read them and Zen keeps other workspaces' pinned tabs asleep; tabs whose address Chrome hides are counted, so the menu can offer every-site access instead.
 * @returns {Promise<{ tabs: Array<chrome.tabs.Tab>, groups: Array<{ title: string, tabs: Array<chrome.tabs.Tab> }>, hidden: number }>}
 */
export async function listMentionTargets () {
  const all = (await queryWindowTabs()).filter((tab) => !tab.hidden && !tab.discarded);
  const tabs = all.filter((tab) => /^https?:/.test(tab.url ?? ''));
  const hidden = await hasAllSites() ? 0 : all.filter((tab) => tab.url === undefined).length;
  let groups = [];
  try {
    const found = await chrome.tabGroups.query({ windowId: chrome.windows.WINDOW_ID_CURRENT });
    groups = found.map((group) => ({ title: group.title || t('mention.unnamedGroup'), color: group.color, tabs: tabs.filter((tab) => tab.groupId === group.id) })).filter((group) => group.tabs.length);
  } catch {
    // noop
  }

  return { tabs, groups, hidden };
}

/**
 * Show the context chips above the composer.
 */
export function renderContext () {
  const pageChip = buildPageChip();
  const shown = new Map([...contextList.children].map((chip) => [chip.dataset.id, chip]));
  const chips = [...(pageChip ? [pageChip] : []), ...contextItems.map((item) => buildChip(item, { removable: true }))]
    .map((chip) => keepChip(shown.get(chip.dataset.id), chip));
  if (chips.length !== contextList.childElementCount || chips.some((chip, index) => contextList.children[index] !== chip)) {
    contextList.replaceChildren(...chips);
  }
  contextList.hidden = contextList.childElementCount === 0;
  updateSendState();
}

/**
 * Reuse the chip already on screen for the same item, so a title change does not replay its entrance or reload its icon.
 * @param {HTMLElement | undefined} shownChip
 * @param {HTMLElement} freshChip
 * @returns {HTMLElement}
 */
function keepChip (shownChip, freshChip) {
  if (!shownChip || !freshChip.dataset.id) {
    return freshChip;
  }
  if (shownChip.dataset.signature !== freshChip.dataset.signature) {
    const shownIcon = shownChip.querySelector('.context-favicon');
    const freshIcon = freshChip.querySelector('.context-open > :first-child');
    if (shownIcon && freshIcon && shownIcon.getAttribute('src') === freshChip.dataset.icon) {
      freshIcon.replaceWith(shownIcon);
    }
    shownChip.className = freshChip.className;
    shownChip.dataset.signature = freshChip.dataset.signature;
    shownChip.replaceChildren(...freshChip.childNodes);
  }

  return shownChip;
}

/**
 * Add a placeholder chip, then replace it with the item once it has been read.
 * @param {string} name
 * @param {string} kind
 * @param {() => Promise<import('./context-items.js').ContextItem>} read
 * @param {{ key?: string, url?: string, icon?: string }} [fields] shown on the placeholder, key spots the same file twice
 * @returns {Promise<void>}
 */
export function addContext (name, kind, read, fields = {}) {
  const placeholder = makeItem({ kind, name, loading: true, ...fields });
  contextItems.push(placeholder);
  renderContext();
  const task = (async () => {
    try {
      const item = await read();
      const index = contextItems.indexOf(placeholder);
      if (index !== -1) {
        contextItems.splice(index, 1, item);
        resolvedItems.set(placeholder, item);
        if (claimedItems.has(placeholder)) {
          claimedItems.add(item);
        }
      }
    } catch (error) {
      placeholder.loading = false;
      placeholder.error = error.message;
      if (error.siteAccess) {
        showError(error.message, {
          detail: t('permission.otherRoutes'),
          action: permissionAction(error),
          retry: (card) => {
            card.remove();
            removeContextWhere((item) => item === placeholder);
            addContext(name, kind, read, fields);
          },
        });
      }
    }
    renderContext();
  })();
  pendingReads.set(placeholder, task);

  return task;
}

/**
 * Attach files picked, dropped or pasted into the composer.
 * @param {Iterable<File>} files
 */
export function addFiles (files) {
  for (const file of files) {
    const key = `file:${file.name}:${file.size}`;
    const existing = contextItems.find((item) => item.key === key);
    if (existing) {
      flashChip(existing.id);
      continue;
    }
    addContext(file.name || 'file', file.type.startsWith('image/') ? 'image' : 'file', async () => ({ ...await readFileItem(file), key }), { key });
  }
}

/**
 * Point at a chip that is already attached instead of adding it twice.
 * @param {string} id
 */
export function flashChip (id) {
  const chip = contextList.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!chip) {
    return;
  }
  chip.classList.remove('is-flash');
  void chip.offsetWidth;
  chip.classList.add('is-flash');
  chip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/**
 * Drop the context chips that match, including ones still loading.
 * @param {(item: import('./context-items.js').ContextItem) => boolean} predicate
 */
export function removeContextWhere (predicate) {
  for (let index = contextItems.length - 1; index >= 0; index -= 1) {
    if (predicate(contextItems[index])) {
      contextItems.splice(index, 1);
    }
  }
  renderContext();
}

/**
 * Attach the readable content of another tab.
 * @param {chrome.tabs.Tab} tab
 */
export function addTabItem (tab) {
  const existing = contextItems.find((item) => item.kind === 'tab' && item.url === tab.url);
  if (existing) {
    flashChip(existing.id);

    return;
  }
  const icon = faviconFor(tab.url, tab.favIconUrl);
  addContext(tab.title || tab.url, 'tab', async () => {
    const material = await readTabMaterial(tab);

    return makeItem({ kind: 'tab', name: material.title || tab.title || tab.url, url: tab.url, icon, text: `${material.kind === 'youtube-transcript' ? 'YouTube transcript\n' : ''}${material.body}`, truncated: material.truncated });
  }, { url: tab.url, icon });
}

/**
 * Tell whether the composer holds any unclaimed, non-error context item.
 * @returns {boolean}
 */
export function hasUnclaimedContext () {
  return contextItems.some((item) => !item.error && !claimedItems.has(item));
}

/**
 * Tell whether any submit is currently waiting on claimed context reads.
 * @returns {boolean}
 */
export function hasPendingClaims () {
  return activeClaims.size > 0;
}

/**
 * Cancel every claimed context batch belonging to pending submits and drop its chips.
 */
export function cancelClaimedContext () {
  if (activeClaims.size === 0) {
    return;
  }
  for (const cancel of [...activeClaims]) {
    cancel();
  }
  renderContext();
}

/**
 * Claim current composer context chips so one submit waits for their reads without dropping later files.
 * @returns {{ hasUsable: boolean, cancel: (keepChips?: boolean) => void, take: () => Promise<Array<import('./context-items.js').ContextItem>> }}
 */
export function claimContext () {
  const batch = contextItems.filter((item) => !item.error && !claimedItems.has(item));
  if (batch.length === 0) {
    return { hasUsable: false, cancel () {}, take: async () => [] };
  }
  let cancelled = false;
  let stopWaiting;
  const onCancel = new Promise((resolve) => {
    stopWaiting = resolve;
  });
  for (const item of batch) {
    claimedItems.add(item);
  }
  const release = () => {
    activeClaims.delete(cancel);
    for (const item of batch) {
      claimedItems.delete(item);
      claimedItems.delete(resolvedItems.get(item));
    }
    updateSendState();
  };
  const cancel = (keepChips = false) => {
    if (cancelled) {
      return;
    }
    cancelled = true;
    const drop = new Set(keepChips ? [] : batch.flatMap((item) => [item, resolvedItems.get(item)].filter(Boolean)));
    for (let index = contextItems.length - 1; index >= 0; index -= 1) {
      if (drop.has(contextItems[index])) {
        contextItems.splice(index, 1);
      }
    }
    release();
    stopWaiting();
  };
  activeClaims.add(cancel);

  return {
    hasUsable: true,
    cancel,
    take: async () => {
      try {
        await Promise.race([Promise.all(batch.map((item) => pendingReads.get(item)).filter(Boolean)), onCancel]);
        if (cancelled) {
          return [];
        }
        const ready = [];
        const taken = new Set();
        for (const item of batch) {
          const current = resolvedItems.get(item) ?? item;
          if (contextItems.includes(current) && !current.loading && !current.error) {
            ready.push(current);
            taken.add(current);
          }
        }
        if (taken.size) {
          for (let index = contextItems.length - 1; index >= 0; index -= 1) {
            if (taken.has(contextItems[index])) {
              contextItems.splice(index, 1);
            }
          }
          renderContext();
        }

        return ready;
      } finally {
        release();
      }
    },
  };
}

/**
 * Show what was attached under a user message.
 * @param {HTMLElement} element
 * @param {Array<import('./attachments.js').Attachment>} attachments
 */
export function showMessageContext (element, attachments) {
  if (attachments?.length) {
    element.append(buildMessageContext(attachments));
  }
}

/**
 * Attach files pasted into the composer.
 * @param {ClipboardEvent} event
 * @returns {boolean} whether the paste held files
 */
export function pasteFiles (event) {
  const files = [...(event.clipboardData?.files ?? [])];
  if (files.length) {
    addFiles(files);
  }

  return files.length > 0;
}

/**
 * Drive the slash and mention list from the keyboard.
 * @param {KeyboardEvent} event
 * @returns {boolean} whether the key was handled
 */
export function handleMenuKey (event) {
  if (!state.menu || event.isComposing) {
    return false;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    setMenuActive(state.menu.active + (event.key === 'ArrowDown' ? 1 : -1));

    return true;
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    pickMenu(state.menu.active);

    return true;
  }
  if (event.key === 'Escape') {
    event.stopPropagation();
    closeMenu();

    return true;
  }

  return false;
}
