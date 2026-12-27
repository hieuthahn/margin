import { t } from './i18n.js';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import scss from 'highlight.js/lib/languages/scss';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const LANGUAGES = { bash, css, diff, go, java, javascript, json, markdown, php, python, ruby, scss, shell, sql, swift, typescript, xml, yaml };
for (const [name, definition] of Object.entries(LANGUAGES)) {
  hljs.registerLanguage(name, definition);
}
hljs.registerAliases(['html', 'vue', 'svg'], { languageName: 'xml' });
hljs.registerAliases(['js', 'jsx', 'mjs'], { languageName: 'javascript' });
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['sh', 'zsh'], { languageName: 'bash' });

const COLLAPSE_LINES = 30;
const COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

/**
 * Count the lines of a code block, leaving out trailing blank ones.
 * @param {string} code
 * @returns {number}
 */
function countLines (code) {
  return code.trimEnd().split('\n').length;
}

/**
 * Label a collapsed block's expand button with the number of lines in its code.
 * @param {HTMLElement} button
 * @param {string} code
 */
export function labelExpandButton (button, code) {
  const lineCount = countLines(code);
  if (button.dataset.lines === String(lineCount)) {
    return;
  }
  button.dataset.lines = String(lineCount);
  button.textContent = t('code.showAll', { n: lineCount });
}

/**
 * Highlight each fenced code block and give it a header with its language and a copy button.
 * @param {DocumentFragment | HTMLElement} root
 */
export function enhanceCodeBlocks (root) {
  for (const pre of root.querySelectorAll('pre')) {
    const code = pre.querySelector('code');
    if (!code || pre.parentElement?.classList.contains('code-block')) {
      continue;
    }

    const language = [...code.classList].find((name) => name.startsWith('language-'))?.slice('language-'.length) ?? '';
    if (language && hljs.getLanguage(language)) {
      code.innerHTML = hljs.highlight(code.textContent, { language, ignoreIllegals: true }).value;
      code.classList.add('hljs');
    }

    const block = document.createElement('div');
    block.className = 'code-block';
    block.dataset.language = language;
    const head = document.createElement('div');
    head.className = 'code-head';
    const label = document.createElement('span');
    label.textContent = language || 'code';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'code-copy';
    copy.innerHTML = `${COPY_ICON}<span>${t('code.copy')}</span>`;
    head.append(label, copy);
    pre.replaceWith(block);
    block.append(head, pre);
    if (countLines(code.textContent) > COLLAPSE_LINES && language !== 'mermaid') {
      block.classList.add('is-collapsed');
      const expand = document.createElement('button');
      expand.type = 'button';
      expand.className = 'code-expand';
      labelExpandButton(expand, code.textContent);
      block.append(expand);
    }
  }
}

/**
 * Expand a collapsed code block, or collapse it again.
 * @param {HTMLButtonElement} button
 */
export function toggleCodeBlock (button) {
  const collapsed = button.closest('.code-block').classList.toggle('is-collapsed');
  button.textContent = collapsed ? t('code.showAll', { n: Number(button.dataset.lines) }) : t('code.collapse');
}

/**
 * Copy a code block's text and confirm on its button.
 * @param {HTMLButtonElement} button
 * @returns {Promise<void>}
 */
export async function copyCodeBlock (button) {
  const code = button.closest('.code-block')?.querySelector('pre code');
  if (!code) {
    return;
  }
  await navigator.clipboard.writeText(code.textContent);
  button.innerHTML = `${CHECK_ICON}<span>${t('code.copied')}</span>`;
  setTimeout(() => {
    button.innerHTML = `${COPY_ICON}<span>${t('code.copy')}</span>`;
  }, 1500);
}
