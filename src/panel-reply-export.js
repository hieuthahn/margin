import { CHECK_ICON, IMAGE_ICON, SHARE_ICON, TABLE_ICON } from './panel-dom.js';
import { t } from './i18n.js';
import { tablesToTsv } from './table-export.js';
import { replyToPng } from './reply-image.js';
import { state } from './panel-state.js';

/**
 * Show a done state on a reply button for a moment, then put its icon and name back.
 * @param {HTMLButtonElement} button
 * @param {string} icon
 * @param {string} labelKey
 * @param {string} doneKey
 */
function flashDone (button, icon, labelKey, doneKey) {
  button.innerHTML = CHECK_ICON;
  button.title = t(doneKey);
  setTimeout(() => {
    button.innerHTML = icon;
    button.title = t(labelKey);
  }, 1500);
}

/**
 * Download a blob as a file named after a title.
 * @param {string} title
 * @param {string} extension
 * @param {Blob} blob
 */
export function downloadBlob (title, extension, blob) {
  const name = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'margin';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Download text as a Markdown file named after the conversation.
 * @param {string} title
 * @param {string} markdown
 */
export function saveMarkdown (title, markdown) {
  downloadBlob(title, 'md', new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
}

/**
 * Open the system share sheet for a reply, or save it as a Markdown file where sharing is unavailable.
 * @param {HTMLButtonElement} button
 * @param {string} markdown
 * @returns {Promise<void>}
 */
export async function shareReply (button, markdown) {
  const title = state.conversation?.title || 'Margin';
  // macOS lists a separate title as a second shared item, so the text goes alone.
  const payload = { text: markdown };
  if (navigator.canShare?.(payload)) {
    try {
      await navigator.share(payload);

      return;
    } catch (error) {
      if (error.name === 'AbortError') {
        return;
      }
    }
  }
  saveMarkdown(title, markdown);
  flashDone(button, SHARE_ICON, 'action.share', 'action.saved');
}

/**
 * Build the button that copies a reply's tables as tab-separated rows, which paste into a spreadsheet as cells.
 * @param {(className: string, html: string, data?: Record<string, string>) => HTMLButtonElement} buildActionButton
 * @param {() => string} replyText
 * @returns {HTMLButtonElement}
 */
export function buildTableCopyButton (buildActionButton, replyText) {
  const button = buildActionButton('reply-action reply-icon reply-table', TABLE_ICON);
  button.title = t('action.copyTable');
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(tablesToTsv(replyText()));
    flashDone(button, TABLE_ICON, 'action.copyTable', 'action.copiedTable');
  });

  return button;
}

/**
 * Build the button that copies a reply as a PNG, saving the file where the clipboard refuses images.
 * @param {(className: string, html: string, data?: Record<string, string>) => HTMLButtonElement} buildActionButton
 * @param {HTMLElement} element
 * @returns {HTMLButtonElement}
 */
export function buildImageCopyButton (buildActionButton, element) {
  const button = buildActionButton('reply-action reply-icon reply-image', IMAGE_ICON);
  button.title = t('action.copyImage');
  button.addEventListener('click', async () => {
    const png = replyToPng(element);
    png.catch(() => {});
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      flashDone(button, IMAGE_ICON, 'action.copyImage', 'action.copiedImage');
    } catch {
      try {
        downloadBlob(state.conversation?.title || 'margin', 'png', await png);
        flashDone(button, IMAGE_ICON, 'action.copyImage', 'action.savedImage');
      } catch {
        button.title = t('action.imageFailed');
      }
    }
  });

  return button;
}
