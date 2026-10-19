import { t } from './i18n.js';
import { inspectDesignMd, isMissingHost } from './llm.js';

const DESIGN_MD_FENCE = /^(`{3,}|~{3,})[ \t]*(?:markdown|md)?[ \t]*\n(---\n[\s\S]*?)\n\1[ \t]*$/m;
const DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>';
const FILE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 13H8"/><path d="M16 17H8"/><path d="M16 13h-2"/></svg>';
const EXPORTS = Object.freeze([
  { file: 'tokens.json', label: 'DTCG tokens.json', type: 'application/json' },
  { file: 'tailwind-theme.css', label: 'Tailwind v4', type: 'text/css' },
  { file: 'tokens.css', label: 'CSS variables', type: 'text/css' },
]);

/**
 * Return the DESIGN.md document fenced inside a reply, or null when there is none.
 * @param {string} markdown
 * @returns {string | null}
 */
export function extractDesignMd (markdown) {
  const match = markdown.match(DESIGN_MD_FENCE);

  return match ? `${match[2].trim()}\n` : null;
}

const DOWNLOAD_ASK = /download|tải|\bsave\b|\bfiles?\b|tệp|tập tin/i;

/**
 * Drop follow-ups that ask for a file the DESIGN.md card already offers as a download.
 * @param {Array<string>} suggestions
 * @returns {Array<string>}
 */
export function withoutDownloadAsks (suggestions) {
  return suggestions.filter((text) => !DOWNLOAD_ASK.test(text));
}

/**
 * Save text as a file through a temporary link.
 * @param {string} filename
 * @param {string} text
 * @param {string} type
 */
function downloadText (filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Build one download button for the DESIGN.md card.
 * @param {string} label
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function buildDownloadButton (label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'design-md-download';
  button.innerHTML = `${DOWNLOAD_ICON}<span></span>`;
  button.querySelector('span').textContent = label;
  button.addEventListener('click', onClick);

  return button;
}

/**
 * Describe a lint summary in one short line.
 * @param {{ errors: number, warnings: number }} summary
 * @returns {string}
 */
function describeSummary ({ errors, warnings }) {
  if (errors === 0 && warnings === 0) {
    return t('design.passed');
  }

  return t('design.summary', { errors, warnings });
}

/**
 * Build the prompt that asks the model to fix the lint findings.
 * @param {Array<{ severity: string, path?: string, message: string }>} findings
 * @returns {string}
 */
function buildFixPrompt (findings) {
  const lines = findings.map((finding) => `- ${finding.severity}${finding.path ? ` ${finding.path}` : ''}: ${finding.message}`);

  return [
    t('design.fixIntro'),
    ...lines,
    t('design.fixOutro'),
  ].join('\n');
}

/**
 * Build the card that lints a DESIGN.md and offers it and its token exports as downloads.
 * @param {string} designMd
 * @returns {HTMLElement}
 */
export function buildDesignMdCard (designMd) {
  const card = document.createElement('section');
  card.className = 'design-md';
  card.innerHTML = `<header class="design-md-head">${FILE_ICON}<strong>DESIGN.md</strong><span class="design-md-status"></span></header><div class="design-md-actions"></div>`;
  const status = card.querySelector('.design-md-status');
  status.textContent = t('design.checking');
  const actions = card.querySelector('.design-md-actions');
  actions.append(buildDownloadButton('DESIGN.md', () => downloadText('DESIGN.md', designMd, 'text/markdown')));

  inspectDesignMd(designMd).then((result) => {
    status.textContent = describeSummary(result.summary);
    status.classList.toggle('has-errors', result.summary.errors > 0);
    status.classList.toggle('passed', result.summary.errors === 0 && result.summary.warnings === 0);
    for (const { file, label, type } of EXPORTS) {
      const text = result.exports[file];
      if (text) {
        actions.append(buildDownloadButton(label, () => downloadText(file, text, type)));
      }
    }
    if (result.findings.length > 0) {
      const details = document.createElement('details');
      details.className = 'design-md-findings';
      const summary = document.createElement('summary');
      summary.textContent = t('design.findings');
      const list = document.createElement('ul');
      list.append(...result.findings.map((finding) => {
        const item = document.createElement('li');
        item.dataset.severity = finding.severity;
        item.textContent = `${finding.path ? `${finding.path}: ` : ''}${finding.message}`;

        return item;
      }));
      const fix = document.createElement('button');
      fix.type = 'button';
      fix.className = 'reply-action quick-action design-md-fix';
      fix.textContent = t('design.fix');
      fix.dataset.prompt = buildFixPrompt(result.findings);
      details.append(summary, list, fix);
      card.append(details);
    }
  }).catch((error) => {
    if (isMissingHost(error)) {
      status.textContent = t('design.needHost');

      return;
    }
    status.textContent = t('design.lintFailed', { error: error.message });
    status.classList.add('has-errors');
  });

  return card;
}
