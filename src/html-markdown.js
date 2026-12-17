import { composedClone } from './shadow-clone.js';

const BLOCKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'DETAILS', 'SUMMARY', 'ADDRESS', 'FORM', 'FIELDSET']);
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'LINK', 'META']);
const NOISE = 'script, style, link, meta, noscript, template, svg, canvas, iframe, nav, [aria-hidden="true"], [hidden]';

/**
 * Pick a code fence longer than any backtick run inside the code.
 * @param {string} code
 * @returns {string}
 */
function fenceFor (code) {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));

  return '`'.repeat(Math.max(3, longest + 1));
}

/**
 * Read a code block's language from a `language-x` or `lang-x` class on it or its first child.
 * @param {Element} pre
 * @returns {string}
 */
function codeLanguage (pre) {
  const classes = `${pre.className} ${pre.firstElementChild?.className ?? ''}`;

  return classes.match(/\b(?:language|lang)-([\w+#-]+)/)?.[1] ?? '';
}

/**
 * Render a table as Markdown rows, one line per row.
 * @param {Element} table
 * @param {(node: Node) => string} inline
 * @returns {string}
 */
function tableRows (table, inline) {
  const rows = [...table.querySelectorAll('tr')].filter((row) => row.closest('table') === table);
  const lines = rows.map((row) => `| ${[...row.children].map((cell) => inline(cell).replace(/\|/g, '\\|').trim()).join(' | ')} |`);
  if (lines.length) {
    lines.splice(1, 0, `|${' --- |'.repeat(rows[0].children.length)}`);
  }

  return lines.join('\n');
}

/**
 * Convert an HTML subtree to Markdown that keeps headings, lists, code, quotes and tables.
 * Links keep their text only, because their addresses grew real pages by 40 to 70 percent.
 * @param {Node} root
 * @returns {string}
 */
export function htmlToMarkdown (root) {
  const inline = (node) => [...node.childNodes].map(render).join('').replace(/\s+/g, ' ');
  const blocks = (node) => [...node.childNodes].map(render).join('');
  const list = (node) => {
    const ordered = node.tagName === 'OL';
    let number = Number(node.getAttribute('start')) || 1;

    return `\n\n${[...node.children].filter((item) => item.tagName === 'LI').map((item) => {
      const marker = ordered ? `${number++}. ` : '- ';
      const indent = ' '.repeat(marker.length);
      const body = toMarkdownText(blocks(item), '\n').replace(/\n(?=[^\n])/g, `\n${indent}`);

      return `${marker}${body}`;
    }).join('\n')}\n\n`;
  };

  /**
   * Render one node and its subtree.
   * @param {Node} node
   * @returns {string}
   */
  function render (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE || SKIPPED.has(node.tagName)) {
      return '';
    }
    const tag = node.tagName;
    if (/^H[1-6]$/.test(tag)) {
      return `\n\n${'#'.repeat(Number(tag[1]))} ${inline(node).trim()}\n\n`;
    }
    if (tag === 'PRE') {
      const code = node.textContent.replace(/\n$/, '');
      const fence = fenceFor(code);

      return `\n\n${fence}${codeLanguage(node)}\n${code}\n${fence}\n\n`;
    }
    if (tag === 'CODE') {
      const code = node.textContent;
      const ticks = code.includes('`') ? '``' : '`';

      return code.trim() ? `${ticks}${code}${ticks}` : '';
    }
    if (tag === 'UL' || tag === 'OL') {
      return list(node);
    }
    if (tag === 'TABLE') {
      return `\n\n${tableRows(node, inline)}\n\n`;
    }
    if (tag === 'BLOCKQUOTE') {
      return `\n\n${toMarkdownText(blocks(node)).replace(/^/gm, '> ')}\n\n`;
    }
    if (tag === 'BR') {
      return '\n';
    }
    if (tag === 'HR') {
      return '\n\n---\n\n';
    }
    if (tag === 'LI') {
      return `\n- ${inline(node).trim()}\n`;
    }
    const inner = blocks(node);

    return BLOCKS.has(tag) ? `\n\n${inner}\n\n` : inner;
  }

  return toMarkdownText(render(root));
}

/**
 * Trim stray spaces at line edges and cap runs of line breaks outside code fences, keeping list indents.
 * @param {string} text
 * @param {string} [maxBreak] - The longest run of line breaks to keep.
 * @returns {string}
 */
function toMarkdownText (text, maxBreak = '\n\n') {
  const longRun = new RegExp(`\\n{${maxBreak.length + 1},}`, 'g');

  return text.split(/((?<=\n)(`{3,})[^\n]*\n[\s\S]*?\n\2(?=\n))/)
    .map((part, index) => (index % 3 === 0 ? part.replace(/[ \t]+\n/g, '\n').replace(/\n (?=\S)/g, '\n').replace(longRun, maxBreak) : index % 3 === 1 ? part : ''))
    .join('')
    .trim();
}

/**
 * Tell whether the live page renders an element, the visibility rule .MD this page (MIT) uses.
 * @param {Element} element
 * @returns {boolean}
 */
function isRendered (element) {
  // A display:contents wrapper has no box, so checkVisibility() reports it hidden while its children show.
  return element.checkVisibility() || getComputedStyle(element).display === 'contents';
}

/**
 * Convert the visible main region of the page, or its body, to Markdown.
 * @param {Document} doc
 * @returns {string}
 */
export function pageMarkdown (doc) {
  const root = doc.querySelector('main, [role="main"]') ?? doc.body;
  if (!root) {
    return '';
  }
  const clone = composedClone(root, isRendered);
  if (!clone) {
    return '';
  }
  const labelled = [...clone.querySelectorAll('[aria-label]')]
    .filter((element) => [...element.querySelectorAll('[aria-hidden="true"]')].some((hidden) => hidden.textContent.trim()));
  clone.querySelectorAll(NOISE).forEach((element) => element.remove());
  for (const element of labelled.reverse()) {
    if (clone.contains(element) && !element.textContent.trim()) {
      element.textContent = ` ${element.getAttribute('aria-label')} `;
    }
  }

  return htmlToMarkdown(clone);
}
