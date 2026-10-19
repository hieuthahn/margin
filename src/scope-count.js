const PRIORITIES = Object.freeze(['Must', 'Should', 'Could']);
const SCOPE_LINE = /(\d+)(\s*)Must(\s*·\s*)(\d+)(\s*)Should(\s*·\s*)(\d+)(\s*)Could/;

/**
 * Count the table rows that carry a priority tag such as [Must].
 * @param {Array<string>} rows
 * @param {string} priority
 * @returns {number}
 */
function countRows (rows, priority) {
  return rows.filter((row) => row.includes(`[${priority}]`)).length;
}

/**
 * Rewrite the "8 Must · 4 Should · 2 Could" line from the requirement tables, since models miscount it.
 * @param {string} markdown
 * @returns {string}
 */
export function correctScopeCounts (markdown) {
  const rows = markdown.split('\n').filter((line) => line.trimStart().startsWith('|'));
  const [must, should, could] = PRIORITIES.map((priority) => countRows(rows, priority));
  if (must + should + could === 0) {
    return markdown;
  }

  return markdown.replace(SCOPE_LINE, (match, _must, gapMust, dotMust, _should, gapShould, dotShould, _could, gapCould) => `${must}${gapMust}Must${dotMust}${should}${gapShould}Should${dotShould}${could}${gapCould}Could`);
}
