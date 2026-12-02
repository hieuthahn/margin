import { t } from './i18n.js';
import { chatBack, historyList, historySearch, historyView } from './panel-dom.js';
import { clearQueue } from './panel-session.js';
import { openConversation, resetThread } from './panel-history.js';
import { listConversations, removeConversation, restoreConversation, setPinned } from './history-store.js';
import { matchesQuery, siteGroups, timeGroups } from './history-groups.js';
import { buildFavicon, buildHistoryRow, CHEVRON_ICON } from './history-row.js';
import { state } from './panel-state.js';

const UNDO_DELETE_MS = 8000;
const SITE_PREVIEW_ROWS = 3;
const VIEW_KEY = 'historyGroupBy';
const collapsedSites = new Set();
const expandedSites = new Set();
let groupBy = null;
let latestRender = 0;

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
 * Remove a row from the list, lowering its group's count and removing the group when it is empty.
 * @param {HTMLElement} row
 */
function dropFromGroup (row) {
  let heading = row.previousElementSibling;
  while (heading && !heading.classList.contains('history-group')) {
    heading = heading.previousElementSibling;
  }
  row.remove();
  if (!heading) {
    return;
  }
  const members = [];
  for (let next = heading.nextElementSibling; next && !next.classList.contains('history-group'); next = next.nextElementSibling) {
    members.push(next);
  }
  if (members.some((member) => member.matches('.history-row, .history-undo'))) {
    const count = heading.querySelector('.history-count');
    count.textContent = String(Number(count.textContent) - 1);
  } else {
    members.forEach((member) => member.remove());
    heading.remove();
  }
}

/**
 * Build the row that stands in for a deleted conversation for a few seconds and offers to bring it back.
 * @param {import('./history-store.js').Conversation} stored
 * @returns {HTMLElement}
 */
function buildUndoRow (stored) {
  const row = document.createElement('div');
  row.className = 'history-undo';
  row.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.className = 'history-undo-text';
  const undo = document.createElement('button');
  undo.type = 'button';
  undo.className = 'history-undo-button';
  undo.textContent = t('history.undo');
  row.append(text, undo);
  // A live region announces text that changes after it is in the page, not text it was born with.
  setTimeout(() => { text.textContent = t('history.deleted', { title: stored.title || t('history.untitled') }); }, 50);

  const expire = setTimeout(() => {
    const hadFocus = row.contains(document.activeElement);
    dropFromGroup(row);
    if (!historyList.querySelector('.history-row, .history-undo')) {
      renderHistory();
    }
    if (hadFocus) {
      historySearch.focus();
    }
  }, UNDO_DELETE_MS);
  undo.addEventListener('click', async () => {
    clearTimeout(expire);
    const restored = await restoreConversation(stored);
    if (restored.reason === 'full') {
      text.textContent = t('history.restoreFull', { title: stored.title || t('history.untitled') });
      undo.remove();

      return;
    }
    await renderHistory();
    historyList.querySelector(`.history-row[data-id="${CSS.escape(stored.id)}"] .history-item`)?.focus();
  });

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
      await openConversation(fresh);
      chatBack.hidden = false;
    },
    onPin: async () => {
      await setPinned(stored.id, !stored.pinned);
      await renderHistory();
      historyList.querySelector(`.history-row[data-id="${CSS.escape(stored.id)}"] .history-pin`)?.focus();
    },
    onDelete: async () => {
      await removeConversation(stored.id);
      if (stored.id === state.conversation?.id) {
        clearQueue();
        resetThread();
      }
      const undoRow = buildUndoRow(stored);
      row.replaceWith(undoRow);
      undoRow.querySelector('button').focus();
    },
  });

  return row;
}

/**
 * Collapse or expand a site group and keep focus on its heading.
 * @param {string} key
 */
async function toggleSite (key) {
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
    heading.addEventListener('click', () => toggleSite(group.key));
    const chevron = document.createElement('span');
    chevron.className = 'history-chevron';
    chevron.innerHTML = CHEVRON_ICON;
    heading.append(chevron, buildFavicon(group.host ? `https://${group.host}/` : ''));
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
 * @param {{ key: string, items: Array<{ id: string }> }} group
 * @returns {HTMLButtonElement}
 */
function buildMoreButton (group) {
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'history-more';
  more.textContent = t('history.more', { n: group.items.length - SITE_PREVIEW_ROWS });
  more.addEventListener('click', async () => {
    expandedSites.add(group.key);
    await renderHistory();
    historyList.querySelector(`.history-row[data-id="${CSS.escape(group.items[SITE_PREVIEW_ROWS].id)}"] .history-item`)?.focus();
  });

  return more;
}

/**
 * Render the history list in the remembered grouping, filtered by the search box.
 * @returns {Promise<void>}
 */
export async function renderHistory () {
  const thisRender = ++latestRender;
  const query = historySearch.value.trim();
  const [stored, mode] = await Promise.all([listConversations(), loadGroupBy()]);
  if (thisRender !== latestRender) {
    return;
  }
  const conversations = query ? stored.filter((conversation) => matchesQuery(conversation, query)) : stored;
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
    if (collapsed) {
      continue;
    }
    const preview = bySite && !query && !expandedSites.has(group.key) && group.items.length > SITE_PREVIEW_ROWS + 1;
    for (const conversation of preview ? group.items.slice(0, SITE_PREVIEW_ROWS) : group.items) {
      fragment.append(buildRow(conversation, query, bySite));
    }
    if (preview) {
      fragment.append(buildMoreButton(group));
    }
  }
  historyList.replaceChildren(fragment);
}

/**
 * Wire the search box, the grouping switch and the / shortcut that focuses the search.
 */
export function wireHistoryList () {
  historySearch.addEventListener('input', () => renderHistory());
  historyView.querySelector('.history-view-switch').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-view]');
    if (!button || button.dataset.view === groupBy) {
      return;
    }
    groupBy = button.dataset.view;
    await chrome.storage.local.set({ [VIEW_KEY]: groupBy });
    await renderHistory();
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
