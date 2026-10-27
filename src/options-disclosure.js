import { t } from './i18n.js';

let lastId = 0;

/**
 * Give an element an id when it has none, and return it.
 * @param {HTMLElement} element
 * @param {string} prefix
 * @returns {string}
 */
function ensureId (element, prefix) {
  if (!element.id) {
    lastId += 1;
    element.id = `${prefix}-${lastId}`;
  }

  return element.id;
}

/**
 * Open or close an editor and keep its toggle's text and state in step.
 * @param {HTMLButtonElement} button
 * @param {HTMLElement} body
 * @param {boolean} open
 * @param {string} [closedKey]
 */
export function setDisclosure (button, body, open, closedKey = 'options.edit') {
  body.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  button.textContent = t(open ? 'options.collapse' : closedKey);
}

/**
 * Tie an Edit button to the editor it opens, and name it after the item so "Edit" says which one.
 * @param {HTMLButtonElement} button
 * @param {HTMLElement} body
 * @param {HTMLElement} name element showing the item's name, read live so a rename follows
 */
export function linkDisclosure (button, body, name) {
  button.setAttribute('aria-controls', ensureId(body, 'editor'));
  button.setAttribute('aria-labelledby', `${ensureId(button, 'editor-toggle')} ${ensureId(name, 'editor-name')}`);
  setDisclosure(button, body, !body.hidden);
}
