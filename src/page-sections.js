const MAX_COMMENT_CHARS = 4000;
const SECTION_LIMITS = Object.freeze({ comments: 150000, tables: 60000, shadow: 60000, frames: 100000, lists: 200000 });

/**
 * @typedef {ReturnType<typeof import('./page-extras.js').collectPageExtras>} FrameExtras
 */

/**
 * Join lines until the next one would pass the limit, and report how many were left out.
 * @param {Array<string>} lines
 * @param {number} limit
 * @returns {{ text: string, dropped: number }}
 */
function fitLines (lines, limit) {
  const kept = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length > limit) {
      break;
    }
    kept.push(line);
    length += line.length + 1;
  }

  return { text: kept.join('\n'), dropped: lines.length - kept.length };
}

/**
 * Render one titled section, noting how many entries the budget left out.
 * @param {string} title
 * @param {Array<string>} lines
 * @param {number} limit
 * @returns {string}
 */
function section (title, lines, limit = Infinity) {
  if (!lines.length) {
    return '';
  }
  const { text, dropped } = fitLines(lines, limit);
  const note = dropped ? `\n(${dropped} more left out to fit the size limit)` : '';

  return `## ${title}\n${text}${note}`;
}

/**
 * Keep the first entry of each key across frames.
 * @template T
 * @param {Array<T>} list
 * @param {(entry: T) => string} keyOf
 * @returns {Array<T>}
 */
function unique (list, keyOf) {
  const seen = new Set();

  return list.filter((entry) => {
    const key = keyOf(entry);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);

    return true;
  });
}

/**
 * Render the sections Readability drops (comments, tables, shadow content, other frames, images, linked files) for every frame.
 * @param {Array<FrameExtras>} frames - Top frame first.
 * @param {{ mainText: string, mainUrl: string }} main - The text already chosen as the main content, so frames repeating it are skipped.
 * @returns {string}
 */
export function formatPageExtras (frames, { mainText, mainUrl }) {
  const comments = unique(frames.flatMap((frame) => frame.comments), (text) => text)
    .map((text, index) => `[${index + 1}] ${text.length > MAX_COMMENT_CHARS ? `${text.slice(0, MAX_COMMENT_CHARS)}…` : text}`.replace(/\n/g, '\n    '));
  const tables = frames.flatMap((frame) => frame.tables).map((table, index) => `Table ${index + 1}\n${table}\n`);
  const words = (text) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
  const mainWords = words(mainText);
  const shadow = frames.flatMap((frame) => frame.shadowText.split('\n\n'))
    .filter((text) => text && !mainWords.includes(words(text)));
  const otherFrames = frames.slice(1)
    .filter((frame) => frame.url !== mainUrl && frame.text.length >= 200 && !mainText.includes(frame.text.slice(0, 200)))
    .map((frame) => `### ${frame.url}\n${frame.text}\n`);
  const listRows = frames.flatMap((frame) => frame.lists ?? []).flatMap((list, index) => [
    `List ${index + 1}`,
    ...list.rows.map((row) => `- ${row.replace(/\n/g, '\n  ')}`),
    ...(list.complete ? [] : ['(Margin stopped here; the list goes on)']),
  ]);
  const images = unique(frames.flatMap((frame) => frame.images), (image) => image.src)
    .map((image) => `- ${image.alt || '(no alt text)'}${image.width ? ` (${image.width}×${image.height})` : ' (not loaded yet)'}: ${image.src}`);
  const files = unique(frames.flatMap((frame) => frame.files), (file) => file.href)
    .map((file) => `- ${file.text || '(no label)'}${file.ext ? ` [${file.ext}]` : ''}: ${file.href}`);

  return [
    section(`Comments and replies (${comments.length})`, comments, SECTION_LIMITS.comments),
    section(`Tables (${tables.length})`, tables, SECTION_LIMITS.tables),
    section('Content inside web components', shadow, SECTION_LIMITS.shadow),
    section(`Other frames (${otherFrames.length})`, otherFrames, SECTION_LIMITS.frames),
    section(`Rows of long lists the page unloads while scrolling (${listRows.filter((line) => line.startsWith('List ')).length})`, listRows, SECTION_LIMITS.lists),
    section(`Images on the page (${images.length})`, images),
    section(`Linked files (${files.length})`, files),
  ].filter(Boolean).join('\n\n');
}
