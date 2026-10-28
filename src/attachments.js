import { t } from './i18n.js';

const ICONS = Object.freeze({
  file: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  image: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>',
  selection: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 6.1H3"/><path d="M21 12.1H3"/><path d="M15.1 18H3"/></svg>',
  tab: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M8 4v5"/></svg>',
  page: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M8 4v5"/></svg>',
});
const CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const SHORT_CHARS = 400;
const SHORT_LINES = 6;
const MAX_PDF_PAGES = 30;
const CODE_LANGUAGES = Object.freeze({ js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', rb: 'ruby', sh: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml', json: 'json', jsonl: 'json', css: 'css', scss: 'scss', html: 'xml', htm: 'xml', xml: 'xml', vue: 'xml', svg: 'xml', sql: 'sql', go: 'go', java: 'java', kt: 'java', swift: 'swift', php: 'php', diff: 'diff' });

const entries = new WeakMap();

/**
 * @typedef {{ kind: string, name: string, url?: string, size?: number, truncated?: boolean, thumb?: string, text?: string, image?: { mediaType: string, data: string }, file?: Blob, loading?: boolean, error?: string }} Attachment
 */

/**
 * Tell whether an attachment is short enough to show in full under the message; documents always open on click.
 * @param {Attachment} entry
 * @returns {boolean}
 */
function isShort (entry) {
  return entry.kind !== 'tab' && Boolean(entry.text) && !/\.(pdf|docx)$/i.test(entry.name) && entry.text.length <= SHORT_CHARS && entry.text.split('\n').length <= SHORT_LINES;
}

/**
 * Format a byte count for people.
 * @param {number} bytes
 * @returns {string}
 */
function formatSize (bytes) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Return the image source to show for an image attachment, full size when it is still in memory.
 * @param {Attachment} entry
 * @returns {string}
 */
function imageSource (entry) {
  return entry.image ? `data:${entry.image.mediaType};base64,${entry.image.data}` : entry.thumb ?? '';
}

/**
 * Build an attachment chip that opens a preview, with an optional remove button beside it.
 * @param {Attachment & { id?: string }} entry
 * @param {{ removable?: boolean }} options
 * @returns {HTMLSpanElement}
 */
export function buildChip (entry, { removable = false } = {}) {
  const chip = document.createElement('span');
  chip.className = `context-chip is-${entry.kind}${entry.loading ? ' is-loading' : ''}${entry.error ? ' is-error' : ''}`;
  if (entry.id) {
    chip.dataset.id = entry.id;
  }
  chip.dataset.signature = JSON.stringify([entry.kind, entry.name, entry.url, entry.icon, entry.thumb, Boolean(entry.loading), entry.error, removable]);
  const previewable = entry.kind !== 'tab' && entry.kind !== 'page';
  const open = document.createElement(previewable ? 'button' : 'span');
  open.className = 'context-open';
  if (previewable) {
    open.type = 'button';
    open.disabled = Boolean(entry.loading || entry.error);
  }
  open.title = entry.error ?? (previewable ? t('preview.open', { name: entry.name }) : entry.url ?? entry.name);
  open.dataset.tipText = '';
  open.innerHTML = '<span class="context-name"></span>';
  open.querySelector('.context-name').textContent = entry.name;
  const source = entry.kind === 'image' ? entry.thumb ?? imageSource(entry) : '';
  if (source) {
    const image = document.createElement('img');
    image.className = 'context-thumb-mini';
    image.alt = '';
    image.src = source;
    open.prepend(image);
  } else {
    open.insertAdjacentHTML('afterbegin', ICONS[entry.kind] ?? ICONS.file);
  }
  if ((entry.kind === 'tab' || entry.kind === 'page') && entry.icon) {
    const favicon = document.createElement('img');
    favicon.className = 'context-favicon';
    favicon.alt = '';
    favicon.src = entry.icon;
    chip.dataset.icon = entry.icon;
    if (favicon.complete && favicon.naturalWidth) {
      open.firstElementChild.replaceWith(favicon);
    } else {
      favicon.addEventListener('load', () => open.firstElementChild.replaceWith(favicon), { once: true });
    }
  }
  if (previewable) {
    entries.set(open, entry);
  }
  chip.append(open);
  if (entry.error) {
    const reason = document.createElement('span');
    reason.className = 'context-reason';
    reason.textContent = entry.error;
    chip.append(reason);
  }
  if (removable) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'context-remove';
    remove.innerHTML = CLOSE_ICON;
    remove.setAttribute('aria-label', t('context.remove', { name: entry.name }));
    chip.append(remove);
  }

  return chip;
}

/**
 * Show what was attached under a user message: image thumbnails and short text inline, the rest as chips that open a preview.
 * @param {Array<Attachment>} list
 * @returns {HTMLDivElement}
 */
export function buildMessageContext (list) {
  const holder = document.createElement('div');
  holder.className = 'message-context';
  const images = list.filter((entry) => entry.kind === 'image' && (entry.thumb || entry.image));
  if (images.length) {
    const grid = document.createElement('div');
    grid.className = 'context-thumbs';
    for (const entry of images) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'context-thumb';
      button.title = t('preview.open', { name: entry.name });
      button.dataset.tipText = '';
      const image = document.createElement('img');
      image.alt = entry.name;
      image.src = entry.thumb ?? imageSource(entry);
      button.append(image);
      entries.set(button, entry);
      grid.append(button);
    }
    holder.append(grid);
  }
  for (const entry of list.filter(isShort)) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `context-excerpt is-${entry.kind}`;
    card.title = t('preview.open', { name: entry.name });
    card.dataset.tipText = '';
    card.innerHTML = `<span class="context-excerpt-head">${ICONS[entry.kind] ?? ICONS.file}<span></span></span><span class="context-excerpt-text"></span>`;
    card.querySelector('.context-excerpt-head span').textContent = entry.name;
    card.querySelector('.context-excerpt-text').textContent = entry.text;
    entries.set(card, entry);
    holder.append(card);
  }
  const rest = list.filter((entry) => !images.includes(entry) && !isShort(entry));
  if (rest.length) {
    const chips = document.createElement('div');
    chips.className = 'context-chips-row';
    chips.append(...rest.map((entry) => buildChip(entry)));
    holder.append(chips);
  }

  return holder;
}

/**
 * Return the preview dialog, creating it on first use.
 * @returns {HTMLDialogElement}
 */
function previewDialog () {
  let dialog = document.getElementById('attachment-preview');
  if (dialog) {
    return dialog;
  }
  dialog = document.createElement('dialog');
  dialog.id = 'attachment-preview';
  dialog.className = 'preview';
  dialog.innerHTML = `<header class="preview-head"><span class="preview-icon"></span><span class="preview-title"><strong></strong><small></small></span><button type="button" class="preview-copy" hidden>${COPY_ICON}</button><button type="button" class="preview-close">${CLOSE_ICON}</button></header><div class="preview-note" hidden></div><div class="preview-body" tabindex="-1"></div>`;
  dialog.querySelector('.preview-close').title = t('preview.close');
  dialog.querySelector('.preview-copy').title = t('preview.copy');
  dialog.querySelector('.preview-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    dialog.cleanup?.();
    dialog.cleanup = null;
    dialog.querySelector('.preview-body').replaceChildren();
  });
  document.body.append(dialog);

  return dialog;
}

/**
 * Render the pages of a PDF lazily as canvases, capped to keep memory in check.
 * @param {Blob} file
 * @param {HTMLElement} body
 * @param {(text: string) => void} setMeta
 * @returns {Promise<() => void>} cleanup
 */
async function renderPdf (file, body, setMeta) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const shown = Math.min(pdf.numPages, MAX_PDF_PAGES);
  setMeta(pdf.numPages > shown ? t('preview.pagesShown', { shown, total: pdf.numPages }) : t('preview.pages', { n: pdf.numPages }));
  const width = body.clientWidth - 24;
  const observer = new IntersectionObserver((seen) => {
    for (const { target, isIntersecting } of seen) {
      if (!isIntersecting || target.dataset.drawn) {
        continue;
      }
      target.dataset.drawn = '1';
      observer.unobserve(target);
      pdf.getPage(Number(target.dataset.page)).then((page) => {
        const base = page.getViewport({ scale: 1 });
        const ratio = devicePixelRatio || 1;
        const viewport = page.getViewport({ scale: (width / base.width) * ratio });
        target.width = viewport.width;
        target.height = viewport.height;

        return page.render({ canvasContext: target.getContext('2d'), viewport }).promise;
      }).catch(() => {});
    }
  }, { root: body, rootMargin: '400px 0px' });
  for (let number = 1; number <= shown; number++) {
    const page = await pdf.getPage(number);
    const base = page.getViewport({ scale: 1 });
    const canvas = document.createElement('canvas');
    canvas.className = 'preview-page';
    canvas.dataset.page = String(number);
    canvas.style.aspectRatio = `${base.width} / ${base.height}`;
    body.append(canvas);
    observer.observe(canvas);
  }

  return () => {
    observer.disconnect();
    task.destroy();
  };
}

/**
 * Pick the highlight language for a file name, or null for prose.
 * @param {string} name
 * @returns {string | null}
 */
function codeLanguage (name) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';

  return CODE_LANGUAGES[extension] ?? (/^(c|h|cc|cpp|hpp|cs|rs|dart|lua|r|toml|ini|log|csv|tsv|tex|srt|vtt|env|less|svelte)$/.test(extension) ? '' : null);
}

/**
 * Open the preview for one attachment.
 * @param {Attachment} entry
 */
export async function openPreview (entry) {
  const dialog = previewDialog();
  dialog.cleanup?.();
  dialog.cleanup = null;
  const token = Symbol('preview');
  dialog.token = token;
  const body = dialog.querySelector('.preview-body');
  const note = dialog.querySelector('.preview-note');
  const meta = dialog.querySelector('.preview-title small');
  const copy = dialog.querySelector('.preview-copy');
  dialog.querySelector('.preview-icon').innerHTML = ICONS[entry.kind] ?? ICONS.file;
  dialog.querySelector('.preview-title strong').textContent = entry.name;
  dialog.dataset.kind = entry.kind;
  body.replaceChildren();
  const facts = [entry.size ? formatSize(entry.size) : '', entry.url ?? ''].filter(Boolean);
  meta.textContent = facts.join(' · ');
  const notes = [];
  copy.hidden = !entry.text;
  copy.innerHTML = COPY_ICON;
  copy.onclick = async () => {
    await navigator.clipboard.writeText(entry.text);
    copy.innerHTML = CHECK_ICON;
    setTimeout(() => {
      copy.innerHTML = COPY_ICON;
    }, 1500);
  };
  if (!dialog.open) {
    dialog.showModal();
  }
  body.focus();

  if (entry.kind === 'image') {
    const image = document.createElement('img');
    image.className = 'preview-image';
    image.alt = entry.name;
    image.src = imageSource(entry);
    body.append(image);
    if (!entry.image) {
      notes.push(t('preview.thumbOnly'));
    }
  } else if (entry.file && /\.pdf$/i.test(entry.name)) {
    try {
      const cleanup = await renderPdf(entry.file, body, (pages) => {
        meta.textContent = [...facts, pages].join(' · ');
      });
      if (dialog.token === token && dialog.open) {
        dialog.cleanup = cleanup;
      } else {
        cleanup();
      }
    } catch {
      body.replaceChildren(textBlock(entry.text ?? ''));
    }
  } else if (entry.text) {
    const language = codeLanguage(entry.name);
    if (/\.(md|markdown|mdx)$/i.test(entry.name) || language !== null) {
      const { markdownToFragment } = await import('./markdown.js');
      const article = document.createElement('div');
      article.className = 'preview-markdown assistant';
      const fence = '`'.repeat(Math.max(3, ...[...entry.text.matchAll(/`+/g)].map((run) => run[0].length + 1)));
      article.append(markdownToFragment(language === null ? entry.text : `${fence}${language}\n${entry.text}\n${fence}`));
      body.append(article);
    } else {
      body.append(textBlock(entry.text));
    }
    if (/\.pdf$/i.test(entry.name)) {
      notes.push(t('preview.textOnly'));
    }
  } else {
    body.append(textBlock(t('preview.none')));
  }
  if (entry.truncated) {
    notes.push(t('preview.truncated'));
  }
  note.textContent = notes.join(' ');
  note.hidden = notes.length === 0;
}

/**
 * Build a plain text block that keeps line breaks.
 * @param {string} text
 * @returns {HTMLDivElement}
 */
function textBlock (text) {
  const block = document.createElement('div');
  block.className = 'preview-text';
  block.textContent = text;

  return block;
}

/**
 * Open a preview when an attachment chip, thumbnail or excerpt under any of the roots is clicked.
 * @param {...HTMLElement} roots
 */
export function installAttachmentPreview (...roots) {
  for (const root of roots) {
    root.addEventListener('click', (event) => {
      const control = event.target.closest('.context-open, .context-thumb, .context-excerpt');
      const entry = control && entries.get(control);
      if (entry && !control.disabled) {
        openPreview(entry);
      }
    });
  }
}
