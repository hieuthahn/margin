import { t } from './i18n.js';
import { chatBack, historyList, historySearch, historyView } from './panel-dom.js';
import { clearQueue } from './panel-session.js';
import { openConversation, resetThread } from './panel-history.js';
import { deletedConversation, listConversations, pruneExpiredTombstones, removeConversation, restoreConversation, setPinned, UNDO_WINDOW_MS } from './history-store.js';
import { createHistorySearch, siteGroups, timeGroups } from './history-groups.js';
import { buildFavicon, buildHistoryRow, CHEVRON_ICON, updateHistoryMatch } from './history-row.js';
import { state } from './panel-state.js';

const SITE_PREVIEW_ROWS = 3;
const VIEW_KEY = 'historyGroupBy';
const collapsedSites = new Set();
const expandedSites = new Set();
const pendingUndo = new Map();
let groupBy = null;
let latestRender = 0;
let search;
let previousResults;
let revision = 0;

export function clearHistorySearch () {
  revision++;
  search = null;
  previousResults = null;
}

/**
 * Read the remembered way of grouping, time by default.
 * @returns {Promise<'time' | 'site'>}
 */
async function loadGroupBy () {
  if (!groupBy) {
    const { [VIEW_KEY]: saved } = await chrome.storage.local.get(VIEW_KEY);
    groupBy = saved === 'site' ? 'site' : 'time';
  }

  return groupBy;
}

/**
 * Prune expired delete tombstones now and again when the oldest one that remains expires.
 */
async function prunePendingTombstones () {
  const wait = await pruneExpiredTombstones();
  if (wait !== null) {
    setTimeout(prunePendingTombstones, wait + 50);
  }
}

/**
 * Drop a pending Undo when its time ends and redraw the list without it.
 * @param {string} id
 */
async function expireUndo (id) {
  const hadFocus = historyList.querySelector(`.history-undo[data-id="${CSS.escape(id)}"]`)?.contains(document.activeElement);
  pendingUndo.delete(id);
  await renderHistory();
  if (hadFocus) {
    historySearch.focus();
  }
  await pruneExpiredTombstones();
}

/**
 * Drop the pending Undo of every chat that has just reappeared in storage, so an Undo never reverses a newer change.
 * @param {{ oldValue?: Array<{ id: string }>, newValue?: Array<{ id: string }> }} change
 */
function dropReappearedUndos (change) {
  const before = new Set((change.oldValue ?? []).map((conversation) => conversation.id));
  const reappeared = (change.newValue ?? []).filter((conversation) => pendingUndo.has(conversation.id) && !before.has(conversation.id));
  for (const { id } of reappeared) {
    clearTimeout(pendingUndo.get(id).timer);
    pendingUndo.delete(id);
  }
  if (reappeared.length > 0 && !historyView.hidden) {
    renderHistory();
  }
}

/**
 * Show a deleted conversation as a pending Undo row until its tombstone expires.
 * @param {import('./history-store.js').Conversation} stored the row as listed, for display only
 * @param {string} token
 * @param {number} deletedAt when the store recorded the delete, which starts its Undo window
 */
function startUndo (stored, token, deletedAt) {
  clearTimeout(pendingUndo.get(stored.id)?.timer);
  const expiresAt = deletedAt + UNDO_WINDOW_MS;
  const entry = { stored, token, expiresAt, announced: false, failed: false, timer: 0 };
  entry.timer = setTimeout(() => expireUndo(stored.id), Math.max(0, expiresAt - Date.now()));
  pendingUndo.set(stored.id, entry);
}

/**
 * Ask the store to bring a deleted conversation back, and show why when it refuses.
 * @param {{ stored: import('./history-store.js').Conversation, token: string, expiresAt: number, failed: boolean, timer: number }} entry
 */
async function undoDelete (entry) {
  clearTimeout(entry.timer);
  const restored = await restoreConversation(entry.token);
  if (restored.reason === 'full') {
    entry.failed = true;
    entry.timer = setTimeout(() => expireUndo(entry.stored.id), Math.max(0, entry.expiresAt - Date.now()));
    await renderHistory();
    historyList.querySelector(`.history-undo[data-id="${CSS.escape(entry.stored.id)}"] button`)?.focus();

    return;
  }
  if (pendingUndo.get(entry.stored.id) === entry) {
    pendingUndo.delete(entry.stored.id);
  }
  await renderHistory();
  historyList.querySelector(`.history-row[data-id="${CSS.escape(entry.stored.id)}"] .history-item`)?.focus();
}

/**
 * Build the row that stands in for a deleted conversation for a few seconds and offers to bring it back.
 * @param {{ stored: import('./history-store.js').Conversation, token: string, announced: boolean, failed: boolean }} entry
 * @returns {HTMLElement}
 */
function buildUndoRow (entry) {
  const title = entry.stored.title || t('history.untitled');
  const row = document.createElement('div');
  row.className = 'history-undo';
  row.dataset.id = entry.stored.id;
  row.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.className = 'history-undo-text';
  row.append(text);
  const message = entry.failed ? t('history.restoreFull', { title }) : t('history.deleted', { title });
  if (entry.announced || entry.failed) {
    text.textContent = message;
  } else {
    // A live region announces text that changes after it is in the page, not text it was born with.
    setTimeout(() => { text.textContent = message; }, 50);
    entry.announced = true;
  }
  const undo = document.createElement('button');
  undo.type = 'button';
  undo.className = 'history-undo-button';
  undo.textContent = t('history.undo');
  undo.addEventListener('click', () => undoDelete(entry));
  row.append(undo);

  return row;
}

/**
 * Build the row of one conversation and wire what it does when opened, pinned or deleted.
 * @param {import('./history-store.js').Conversation} stored
 * @param {string} query
 * @param {boolean} bySite
 * @returns {HTMLElement}
 */
function buildRow (stored, query, bySite) {
  const row = buildHistoryRow(stored, {
    query,
    bySite,
    current: stored.id === state.conversation?.id,
    onOpen: async () => {
      const fresh = (await listConversations()).find((candidate) => candidate.id === stored.id);
      if (!fresh) {
        await renderHistory();

        return;
      }
      if (await openConversation(fresh)) {
        chatBack.hidden = false;
      }
    },
    onPin: async () => {
      await setPinned(stored.id, !stored.pinned);
      await renderHistory();
      historyList.querySelector(`.history-row[data-id="${CSS.escape(stored.id)}"] .history-pin`)?.focus();
    },
    onDelete: async () => {
      const token = await removeConversation(stored.id);
      if (stored.id === state.conversation?.id) {
        clearQueue();
        resetThread();
      }
      if (!token) {
        await renderHistory();

        return;
      }
      const deleted = await deletedConversation(token);
      if (deleted) {
        startUndo(deleted.conversation, token, deleted.deletedAt);
      } else {
        prunePendingTombstones();
      }
      await renderHistory();
      historyList.querySelector(`.history-undo[data-id="${CSS.escape(stored.id)}"] button`)?.focus();
    },
  });

  return row;
}

/**
 * Collapse or expand a site group and keep focus on its heading, except while a search shows every match.
 * @param {string} key
 */
async function toggleSite (key) {
  if (historySearch.value.trim()) {
    return;
  }
  if (!collapsedSites.delete(key)) {
    collapsedSites.add(key);
  }
  await renderHistory();
  historyList.querySelector(`.history-group[data-key="${CSS.escape(key)}"]`)?.focus();
}

/**
 * Build the heading of one group with its name and count, which is a toggle in the site view.
 * @param {{ key: string, label: string, host?: string, items: Array<unknown> }} group
 * @param {boolean} bySite
 * @param {boolean} collapsed
 * @returns {HTMLElement}
 */
function buildGroupHeading (group, bySite, collapsed) {
  const heading = document.createElement(bySite ? 'button' : 'div');
  heading.className = 'history-group';
  heading.dataset.key = group.key;
  if (bySite) {
    heading.type = 'button';
    heading.classList.add('history-site');
    heading.setAttribute('aria-expanded', String(!collapsed));
    if (historySearch.value.trim()) {
      heading.setAttribute('aria-disabled', 'true');
    }
    heading.addEventListener('click', () => toggleSite(group.key));
    const chevron = document.createElement('span');
    chevron.className = 'history-chevron';
    chevron.innerHTML = CHEVRON_ICON;
    heading.append(chevron, buildFavicon(group.host ? group.items[0].url : ''));
  }
  const name = document.createElement('span');
  name.className = 'history-group-name';
  name.textContent = group.label;
  const count = document.createElement('span');
  count.className = 'history-count';
  count.textContent = String(group.items.length);
  heading.append(name, count);

  return heading;
}

/**
 * Build the button that shows the rest of a site group.
 * @param {string} key
 * @param {Array<{ id: string }>} hidden
 * @returns {HTMLButtonElement}
 */
function buildMoreButton (key, hidden) {
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'history-more';
  more.textContent = t('history.more', { n: hidden.length });
  more.addEventListener('click', async () => {
    expandedSites.add(key);
    await renderHistory();
    historyList.querySelector(`.history-row[data-id="${CSS.escape(hidden[0].id)}"] .history-item`)?.focus();
  });

  return more;
}

async function loadSearch (render) {
  const version = revision;
  const stored = await listConversations();
  if (render !== latestRender || historyView.hidden) return null;
  if (version !== revision) return loadSearch(render);
  for (const id of pendingUndo.keys()) {
    if (stored.some((conversation) => conversation.id === id)) {
      clearTimeout(pendingUndo.get(id).timer);
      pendingUndo.delete(id);
    }
  }
  const pending = [...pendingUndo.values()].map((entry) => entry.stored);
  const shown = pending.length ? [...stored, ...pending].sort((left, right) => right.updatedAt - left.updatedAt) : stored;

  return createHistorySearch(shown);
}

export async function renderHistory () {
  clearHistorySearch();
  await filterHistory();
}

async function filterHistory () {
  const thisRender = ++latestRender;
  const version = revision;
  const query = historySearch.value.trim();
  const [filter, mode] = await Promise.all([search ?? loadSearch(thisRender), loadGroupBy()]);
  if (thisRender !== latestRender || historyView.hidden) {
    return;
  }
  if (version !== revision) return filterHistory();
  search = filter;
  const conversations = filter(query);
  const previous = previousResults;
  previousResults = query && !pendingUndo.size && conversations.length
    ? { conversations, day: new Date().toDateString(), mode }
    : null;
  if (previous && previousResults && previous.mode === mode && previous.day === previousResults.day
    && previous.conversations.length === conversations.length
    && conversations.every((item, index) => item === previous.conversations[index])) {
    const matches = new Map(conversations.map((item) => [item.id, item]));
    for (const row of historyList.querySelectorAll('.history-row')) {
      updateHistoryMatch(row, matches.get(row.dataset.id), query);
    }
    return;
  }
  for (const button of historyView.querySelectorAll('.history-view-switch button')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === mode));
  }

  if (conversations.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = t(query ? 'history.noMatch' : 'history.empty');
    historyList.replaceChildren(empty);

    return;
  }

  const bySite = mode === 'site';
  const fragment = document.createDocumentFragment();
  for (const group of bySite ? siteGroups(conversations) : timeGroups(conversations)) {
    const collapsed = bySite && !query && collapsedSites.has(group.key);
    fragment.append(buildGroupHeading(group, bySite, collapsed));
    const preview = bySite && !query && !expandedSites.has(group.key) && group.items.length > SITE_PREVIEW_ROWS + 1;
    const visible = group.items.filter((conversation, index) => pendingUndo.has(conversation.id) || (!collapsed && (!preview || index < SITE_PREVIEW_ROWS)));
    for (const conversation of visible) {
      fragment.append(pendingUndo.has(conversation.id) ? buildUndoRow(pendingUndo.get(conversation.id)) : buildRow(conversation, query, bySite));
    }
    const hidden = group.items.filter((conversation) => !visible.includes(conversation));
    if (!collapsed && hidden.length > 0) {
      fragment.append(buildMoreButton(group.key, hidden));
    }
  }
  historyList.replaceChildren(fragment);
}

/**
 * Wire the search box, the grouping switch and the / shortcut that focuses the search.
 */
export function wireHistoryList () {
  prunePendingTombstones();
  historySearch.addEventListener('input', filterHistory);
  historyView.querySelector('.history-view-switch').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-view]');
    if (!button || button.dataset.view === groupBy) {
      return;
    }
    groupBy = button.dataset.view;
    await chrome.storage.local.set({ [VIEW_KEY]: groupBy });
    await renderHistory();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.conversations) {
      clearHistorySearch();
      dropReappearedUndos(changes.conversations);
    }
  });
  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing = target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));
    if (event.key === '/' && !typing && !historyView.hidden && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      historySearch.focus();
    }
  });
}
