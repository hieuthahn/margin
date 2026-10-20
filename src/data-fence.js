/**
 * Escape a value for an XML-like attribute in a prompt.
 * @param {unknown} value
 * @returns {string}
 */
export function attributeValue (value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/**
 * Break any closing tag in data that would end its own wrapper early, so text inside it cannot pose as instructions.
 * @param {string} text
 * @param {string} tag
 * @returns {string}
 */
export function fenced (text, tag) {
  return String(text).replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1');
}
