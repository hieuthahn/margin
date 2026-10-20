import { t } from './i18n.js';

export const MAX_ITEM_CHARS = 200_000;
export const MAX_IMAGES = 6;
const MAX_IMAGE_SIDE = 1568;
const THUMB_SIDE = 320;
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const TEXT_NAME = /\.(txt|md|markdown|mdx|csv|tsv|json|jsonl|ya?ml|xml|log|ini|toml|env|sql|sh|zsh|py|js|mjs|cjs|ts|tsx|jsx|css|scss|less|vue|svelte|go|rs|java|kt|swift|rb|php|c|h|cc|cpp|hpp|cs|dart|lua|r|tex|srt|vtt)$/i;

/**
 * @typedef {{
 *   id: string,
 *   kind: 'file' | 'image' | 'selection' | 'tab',
 *   name: string,
 *   url?: string,
 *   text?: string,
 *   image?: { mediaType: string, data: string },
 *   truncated?: boolean,
 *   size?: number,
 *   thumb?: string,
 *   file?: Blob,
 *   key?: string,
 * }} ContextItem
 */

let nextId = 0;

/**
 * Give a context item a unique id.
 * @param {Omit<ContextItem, 'id'>} item
 * @returns {ContextItem}
 */
export function makeItem (item) {
  return { id: `ctx-${nextId++}`, ...item };
}

/**
 * Cap a text and report whether it was cut.
 * @param {string} text
 * @returns {{ text: string, truncated: boolean }}
 */
function capText (text) {
  const clean = text.replace(/\u0000/g, '').trim();

  return clean.length > MAX_ITEM_CHARS ? { text: clean.slice(0, MAX_ITEM_CHARS), truncated: true } : { text: clean, truncated: false };
}

/**
 * Draw a bitmap onto a white canvas no larger than the given side and encode it as base64 JPEG.
 * @param {ImageBitmap} bitmap
 * @param {number} side
 * @param {number} quality
 * @returns {Promise<string>}
 */
async function jpegBase64 (bitmap, side, quality) {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }

  return btoa(binary);
}

/**
 * Downscale an image to the size vision models read best, plus a small thumbnail that is cheap to keep in history.
 * @param {Blob} file
 * @returns {Promise<{ image: { mediaType: string, data: string }, thumb: string }>}
 */
async function encodeImage (file) {
  const bitmap = await createImageBitmap(file);
  const [data, thumb] = await Promise.all([jpegBase64(bitmap, MAX_IMAGE_SIDE, 0.85), jpegBase64(bitmap, THUMB_SIDE, 0.75)]);
  bitmap.close();

  return { image: { mediaType: 'image/jpeg', data }, thumb: `data:image/jpeg;base64,${thumb}` };
}

/**
 * Extract the text of every page of a PDF.
 * @param {ArrayBuffer} buffer
 * @returns {Promise<string>}
 */
async function readPdf (buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await task.promise;
  const pages = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const content = await (await pdf.getPage(number)).getTextContent();
    pages.push(`[page ${number}]\n${content.items.map((item) => `${item.str}${item.hasEOL ? '\n' : ''}`).join('')}`);
    if (pages.join('\n').length > MAX_ITEM_CHARS) {
      break;
    }
  }
  await task.destroy();

  return pages.join('\n\n');
}

/**
 * Read one entry of a zip archive, enough for the XML inside Office files.
 * @param {ArrayBuffer} buffer
 * @param {string} wanted
 * @returns {Promise<string | null>}
 */
async function readZipEntry (buffer, wanted) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) {
    end--;
  }
  if (end < 0) {
    return null;
  }
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  for (let entry = 0; entry < count; entry++) {
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(new Uint8Array(buffer, offset + 46, nameLength));
    if (name === wanted) {
      const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
      const data = new Uint8Array(buffer, dataStart, compressedSize);
      if (method === 0) {
        return decoder.decode(data);
      }
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));

      return new Response(stream).text();
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }

  return null;
}

/**
 * Extract paragraph text from a Word document.
 * @param {ArrayBuffer} buffer
 * @returns {Promise<string>}
 */
async function readDocx (buffer) {
  const xml = await readZipEntry(buffer, 'word/document.xml');
  if (!xml) {
    throw new Error(t('context.badFile'));
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  return [...doc.getElementsByTagNameNS(ns, 'p')]
    .map((paragraph) => [...paragraph.getElementsByTagNameNS(ns, 't')].map((node) => node.textContent).join(''))
    .filter(Boolean)
    .join('\n');
}

/**
 * Turn a dropped, pasted or picked file into a context item.
 * @param {File} file
 * @returns {Promise<ContextItem>}
 */
export async function readFileItem (file) {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(t('context.tooBig', { name: file.name }));
  }
  if (/^image\/(png|jpe?g|webp|gif|bmp)$/.test(file.type)) {
    return makeItem({ kind: 'image', name: file.name || 'image', size: file.size, ...await encodeImage(file) });
  }
  let text;
  let original;
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    text = await readPdf(await file.arrayBuffer());
    original = file;
  } else if (/\.docx$/i.test(file.name)) {
    text = await readDocx(await file.arrayBuffer());
  } else if (/\.html?$/i.test(file.name) || file.type === 'text/html') {
    text = new DOMParser().parseFromString(await file.text(), 'text/html').body?.innerText ?? '';
  } else if (file.type.startsWith('text/') || file.type === 'application/json' || TEXT_NAME.test(file.name)) {
    text = await file.text();
  } else {
    throw new Error(t('context.unsupported', { name: file.name }));
  }
  if (!text.trim()) {
    throw new Error(t('context.empty', { name: file.name }));
  }

  return makeItem({ kind: 'file', name: file.name, size: file.size, ...capText(text), ...(original ? { file: original } : {}) });
}

/**
 * Build a context item from text the user selected on the page.
 * @param {string} text
 * @param {string} url
 * @returns {ContextItem}
 */
export function selectionItem (text, url) {
  const firstLine = text.trim().replace(/\s+/g, ' ');

  return makeItem({ kind: 'selection', name: firstLine.length > 40 ? `${firstLine.slice(0, 40)}…` : firstLine, url, ...capText(text) });
}

/**
 * Escape a value for an XML-like attribute.
 * @param {string} value
 * @returns {string}
 */
function attribute (value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/**
 * Wrap the text items in attachment tags the model treats as data.
 * @param {Array<ContextItem>} items
 * @returns {string}
 */
export function contextText (items) {
  return items.filter((item) => item.text).map((item) => [
    `<attachment kind="${item.kind}" name="${attribute(item.name)}"${item.url ? ` url="${attribute(item.url)}"` : ''}${item.truncated ? ' truncated="true"' : ''}>`,
    item.text,
    '</attachment>',
  ].join('\n')).join('\n\n');
}

/**
 * Turn the image items into Anthropic-shaped image blocks, capped in number.
 * @param {Array<ContextItem>} items
 * @returns {Array<object>}
 */
export function imageBlocks (items) {
  return items.filter((item) => item.image).slice(0, MAX_IMAGES)
    .map((item) => ({ type: 'image', source: { type: 'base64', media_type: item.image.mediaType, data: item.image.data } }));
}

/**
 * Describe an item for the stored message, keeping what a later preview needs but not its text, which contextText already holds.
 * @param {ContextItem} item
 * @returns {{ kind: string, name: string, url?: string, size?: number, truncated?: boolean, thumb?: string }}
 */
export function itemSummary (item) {
  return {
    kind: item.kind,
    name: item.name,
    ...(item.url ? { url: item.url } : {}),
    ...(item.size ? { size: item.size } : {}),
    ...(item.truncated ? { truncated: true } : {}),
    ...(item.thumb ? { thumb: item.thumb } : {}),
    ...(item.icon ? { icon: item.icon } : {}),
  };
}

/**
 * Give stored summaries back their text by reading the attachment blocks of contextText in order.
 * @param {Array<{ kind: string, name: string }>} summaries
 * @param {string} [text] the stored contextText
 * @returns {Array<object>}
 */
export function withAttachmentText (summaries, text = '') {
  const blocks = [...text.matchAll(/^<attachment kind="([^"]*)" name="([^"]*)"[^>]*>\n([\s\S]*?)\n<\/attachment>$/gm)];
  const unescape = (value) => value.replaceAll('&lt;', '<').replaceAll('&quot;', '"').replaceAll('&amp;', '&');
  let cursor = 0;

  return summaries.map((summary) => {
    const index = blocks.findIndex((block, position) => position >= cursor && block[1] === summary.kind && unescape(block[2]) === summary.name);
    if (index === -1) {
      return summary;
    }
    cursor = index + 1;

    return { ...summary, text: blocks[index][3] };
  });
}
