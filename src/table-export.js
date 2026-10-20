const SEPARATOR_ROW = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

/**
 * Split one Markdown table row into cells, keeping escaped pipes inside a cell.
 * @param {string} line
 * @returns {Array<string>}
 */
function cellsOf (line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((cell) => inertCell(plainText(cell.replaceAll('\\|', '|'))));
}

const FORMULA_START = /^[=+\-@]/;
const PLAIN_NUMBER = /^[+-]?\d[\d.,]*%?$/;

/**
 * Keep a cell from running as a spreadsheet formula when pasted, while numbers such as -5 stay numbers.
 * @param {string} cell
 * @returns {string}
 */
function inertCell (cell) {
  return FORMULA_START.test(cell) && !PLAIN_NUMBER.test(cell) ? `'${cell}` : cell;
}

/**
 * Drop inline Markdown so a spreadsheet cell holds the words only.
 * @param {string} text
 * @returns {string}
 */
function plainText (text) {
  return text.trim()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`|~~)/g, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/[\t\n]/g, ' ');
}

/**
 * Turn every Markdown table in a reply into tab-separated rows that paste into Google Sheets or Excel as cells.
 * @param {string} markdown
 * @returns {string} empty when the reply holds no table
 */
export function tablesToTsv (markdown) {
  const tables = [];
  let rows = [];
  for (const line of markdown.split('\n')) {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (!SEPARATOR_ROW.test(line.trim())) {
        rows.push(cellsOf(line).join('\t'));
      }
    } else if (rows.length) {
      tables.push(rows.join('\n'));
      rows = [];
    }
  }
  if (rows.length) {
    tables.push(rows.join('\n'));
  }

  return tables.join('\n\n');
}
