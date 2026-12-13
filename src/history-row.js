import { t } from './i18n.js';
import { loadSiteIcon } from './history-favicon.js';
import { hostOfUrl, lastQuestion, rowTime, snippetAround } from './history-groups.js';

const SVG_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true">';
export const PIN_ICON = `${SVG_OPEN}<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;
export const TRASH_ICON = `${SVG_OPEN}<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>`;
export const CHEVRON_ICON = `${SVG_OPEN}<path d="m6 9 6 6 6-6"/></svg>`;

/**
 * Build the site icon the browser already has for a page address, or its first letter on a colour from the host when there is none.
 * @param {string} url
 * @returns {HTMLElement}
 */
export function buildFavicon (url) {
  const host = hostOfUrl(url);
  const favicon = document.createElement('span');
  favicon.className = 'history-fav';
  favicon.textContent = /[\p{L}\p{N}]/u.test(host.charAt(0)) ? host.charAt(0).toLocaleUpperCase() : '·';
  favicon.style.setProperty('--hue', String([...host].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 360, 7)));
  if (chrome.runtime.getManifest().permissions?.includes('favicon')) {
    loadSiteIcon(url).then((icon) => {
      if (icon) {
        favicon.classList.add('has-icon');
        favicon.replaceChildren(icon);
      }
    });
  }

  return favicon;
}

/**
 * Fill an element with text, wrapping every match of the whole query, or else of each query word, in a mark.
 * @param {HTMLElement} element
 * @param {string} text
 * @param {string} query
 * @returns {HTMLElement}
 */
export function fillHighlighted (element, text, query) {
  element.dir = 'auto';
  if (!query) {
    element.textContent = text;

    return element;
  }
  const words = query.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const alone = [...new Set(words)].toSorted((left, right) => right.length - left.length);
  const pattern = new RegExp(`(${[words.join('\\s+'), ...alone].join('|')})`, 'giu');
  element.replaceChildren(...text.split(pattern).map((part, index) => {
    if (index % 2 === 0) {
      return part;
    }
    const mark = document.createElement('mark');
    mark.textContent = part;

    return mark;
  }));

  return element;
}

/**
 * Build an icon-only button that sits on the right of a row.
 * @param {string} className
 * @param {string} icon
 * @param {string} tip
 * @param {string} label
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function buildAction (className, icon, tip, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `icon-button history-action ${className}`;
  button.dataset.tip = tip;
  button.setAttribute('aria-label', label);
  button.innerHTML = icon;
  button.addEventListener('click', onClick);

  return button;
}

export function updateHistoryMatch (row, stored, query) {
  const title = row.querySelector('.history-title');
  fillHighlighted(title, title.title, query);
  fillHighlighted(row.querySelector('.history-excerpt'), (query && snippetAround(stored, query)) || lastQuestion(stored), query);
}

/**
 * Build one history row: site icon, title, last question, time, and pin and delete buttons that appear on hover or focus.
 * @param {import('./history-store.js').Conversation} stored
 * @param {{ query: string, bySite: boolean, current: boolean, onOpen: () => void, onPin: () => void, onDelete: () => void }} options
 * @returns {HTMLElement}
 */
export function buildHistoryRow (stored, { query, bySite, current, onOpen, onPin, onDelete }) {
  const name = stored.title || t('history.untitled');
  const row = document.createElement('div');
  row.className = 'history-row';
  row.dataset.id = stored.id;
  const item = document.createElement('button');
  item.type = 'button';
  item.className = current ? 'history-item current' : 'history-item';
  if (current) {
    item.setAttribute('aria-current', 'true');
  }

  const lead = bySite ? document.createElement('span') : buildFavicon(stored.url);
  if (bySite) {
    lead.className = 'history-lead';
    lead.innerHTML = stored.pinned ? PIN_ICON : '';
  }
  const title = document.createElement('span');
  title.className = 'history-title';
  title.title = name;
  const time = document.createElement('span');
  time.className = 'history-time';
  time.textContent = rowTime(stored.updatedAt);
  const excerpt = document.createElement('span');
  excerpt.className = 'history-excerpt';
  item.append(lead, title, time, excerpt);
  item.addEventListener('click', onOpen);

  const actions = document.createElement('div');
  actions.className = 'history-actions';
  actions.append(
    buildAction('history-pin', PIN_ICON, t(stored.pinned ? 'history.unpin' : 'history.pin'), t(stored.pinned ? 'history.unpinNamed' : 'history.pinNamed', { title: name }), onPin),
    buildAction('history-delete', TRASH_ICON, t('history.delete'), t('history.deleteNamed', { title: name }), onDelete),
  );
  actions.firstElementChild.setAttribute('aria-pressed', String(Boolean(stored.pinned)));
  row.append(item, actions);
  updateHistoryMatch(row, stored, query);

  return row;
}
