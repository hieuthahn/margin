import { currentLocale, t } from './i18n.js';

const SNIPPET_BEFORE = 30;
const SNIPPET_AFTER = 70;
const EXCERPT_LIMIT = 200;

/**
 * Find midnight that starts the calendar day a number of days before the day of a moment, so a DST change never shifts it.
 * @param {number} now
 * @param {number} daysAgo
 * @returns {number}
 */
function startOfDay (now, daysAgo) {
  const date = new Date(now);

  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysAgo).getTime();
}

/**
 * Collapse every run of whitespace to one space.
 * @param {string} text
 * @returns {string}
 */
function oneLine (text) {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Name the site of a page address without the leading www., or an empty string when there is none.
 * @param {string | undefined} url
 * @returns {string}
 */
export function hostOfUrl (url) {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

/**
 * Tell whether a conversation matches a search in its title, address or any message.
 * @param {import('./history-store.js').Conversation} stored
 * @param {string} query
 * @returns {boolean}
 */
export function matchesQuery (stored, query) {
  const needle = oneLine(query).toLowerCase();

  return oneLine(stored.title).toLowerCase().includes(needle)
    || stored.url.toLowerCase().includes(needle)
    || stored.messages.some((message) => oneLine(message.text).toLowerCase().includes(needle));
}

/**
 * Take the text of the newest question the user asked, on one line.
 * @param {import('./history-store.js').Conversation} stored
 * @returns {string}
 */
export function lastQuestion (stored) {
  const message = stored.messages.findLast((candidate) => candidate.role === 'user');

  return message ? oneLine(message.text).slice(0, EXCERPT_LIMIT) : '';
}

/**
 * Cut a short piece of the newest message that contains the query, with an ellipsis on each cut side.
 * @param {import('./history-store.js').Conversation} stored
 * @param {string} query
 * @returns {string | null} null when no message contains the query
 */
export function snippetAround (stored, query) {
  const needle = oneLine(query).toLowerCase();
  for (const message of stored.messages.toReversed()) {
    const text = oneLine(message.text);
    const at = text.toLowerCase().indexOf(needle);
    if (at < 0) {
      continue;
    }
    const start = Math.max(0, at - SNIPPET_BEFORE);
    const end = Math.min(text.length, at + needle.length + SNIPPET_AFTER);

    return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
  }

  return null;
}

/**
 * Format when a conversation was last active in as few characters as fit a row: the clock today, the weekday this week, the date before.
 * @param {number} timestamp
 * @param {number} [now]
 * @returns {string}
 */
export function rowTime (timestamp, now = Date.now()) {
  const locale = currentLocale();
  const date = new Date(timestamp);
  if (timestamp >= startOfDay(now, 0)) {
    return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  if (timestamp >= startOfDay(now, 6)) {
    return date.toLocaleDateString(locale, { weekday: 'short' });
  }
  const sameYear = date.getFullYear() === new Date(now).getFullYear();

  return date.toLocaleDateString(locale, sameYear ? { day: '2-digit', month: '2-digit' } : { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/**
 * Name the calendar month of a timestamp, such as "Tháng 11, 2026".
 * @param {number} timestamp
 * @returns {string}
 */
function monthLabel (timestamp) {
  const date = new Date(timestamp);
  const month = new Intl.DateTimeFormat(currentLocale(), { month: 'long' }).format(date);

  return t('group.month', { month: month.charAt(0).toLocaleUpperCase(currentLocale()) + month.slice(1), year: date.getFullYear() });
}

/**
 * Split newest-first conversations into pinned, today, yesterday, the last 7 days, the last 30 days, then one group per month.
 * @param {Array<import('./history-store.js').Conversation>} conversations
 * @param {number} [now]
 * @returns {Array<{ key: string, label: string, items: Array<import('./history-store.js').Conversation> }>}
 */
export function timeGroups (conversations, now = Date.now()) {
  const groups = new Map();
  const place = (key, label, stored) => {
    if (!groups.has(key)) {
      groups.set(key, { key, label, items: [] });
    }
    groups.get(key).items.push(stored);
  };
  const pinned = conversations.filter((stored) => stored.pinned);
  for (const stored of pinned) {
    place('pinned', t('group.pinned'), stored);
  }
  for (const stored of conversations.filter((candidate) => !candidate.pinned)) {
    const at = stored.updatedAt;
    if (at >= startOfDay(now, 0)) {
      place('today', t('group.today'), stored);
    } else if (at >= startOfDay(now, 1)) {
      place('yesterday', t('group.yesterday'), stored);
    } else if (at >= startOfDay(now, 7)) {
      place('week', t('group.week'), stored);
    } else if (at >= startOfDay(now, 30)) {
      place('last30', t('group.last30'), stored);
    } else {
      const date = new Date(at);
      place(`month:${date.getFullYear()}-${date.getMonth()}`, monthLabel(at), stored);
    }
  }

  return [...groups.values()];
}

/**
 * Split newest-first conversations by site, most recently used site first, with the ones that have no page last.
 * @param {Array<import('./history-store.js').Conversation>} conversations
 * @returns {Array<{ key: string, label: string, host: string, items: Array<import('./history-store.js').Conversation> }>}
 */
export function siteGroups (conversations) {
  const groups = new Map();
  for (const stored of conversations) {
    const host = hostOfUrl(stored.url);
    if (!groups.has(host)) {
      groups.set(host, { key: host || 'none', label: host || t('group.noSite'), host, items: [] });
    }
    groups.get(host).items.push(stored);
  }
  const noPage = groups.get('');
  groups.delete('');

  return [...groups.values(), ...(noPage ? [noPage] : [])];
}
