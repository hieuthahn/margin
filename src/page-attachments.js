import { MAX_IMAGES, readFileItem } from './context-items.js';
import { getActiveTab } from './page-context.js';
import { collectPageExtras, fetchPageResource } from './page-extras.js';

export const ATTACHMENT_TOOL_NAME = 'read_page_attachment';
export const ATTACHMENT_TOOL_RULE = `You can call ${ATTACHMENT_TOOL_NAME} with a URL listed under "Linked files" or "Images on the page" in <page_content> to read that file's text or see that image. Call it when the answer depends on an attachment, one URL per call.`;

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_RESULT_CHARS = 100000;
const BUSY_FRAME_MS = 1000;
const READY_FRAME_MS = 150;
const LATE_FRAME_MS = 10000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @typedef {{ url: string, name: string, kind: 'file' | 'image', frameId: number, frameOrigin: string }} PageAttachment
 * @typedef {{ text: string, images?: Array<object>, failed?: boolean }} AttachmentResult
 */

/**
 * Name an attachment from its label, else from the last part of its address.
 * @param {string} label
 * @param {string} url
 * @returns {string}
 */
function attachmentName (label, url) {
  const segment = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '');

  return segment || label || new URL(url).host;
}

/**
 * Tell whether an attachment URL shares the non-opaque origin of the frame that listed it.
 * @param {PageAttachment} entry
 * @returns {boolean}
 */
function matchesFrameOrigin (entry) {
  if (!entry.frameOrigin || entry.frameOrigin === 'null') {
    return false;
  }
  try {
    return new URL(entry.url).origin === entry.frameOrigin;
  } catch {
    return false;
  }
}

/**
 * Read one or every frame of the tab, leaving out frames that refuse scripts or go away meanwhile.
 * @param {number} tabId
 * @param {{ allFrames?: boolean, frameIds?: Array<number> }} where
 * @param {{ injectImmediately?: boolean }} [options] without injectImmediately a frame answers once its document is parsed
 * @returns {Promise<Array<chrome.scripting.InjectionResult>>}
 */
function readFrames (tabId, where, options = {}) {
  return chrome.scripting.executeScript({ target: { tabId, ...where }, func: collectPageExtras, ...options }).catch(() => []);
}

/**
 * List the files and images the frames show, preferring a frame whose origin matches each URL.
 * @param {Map<number, ReturnType<typeof collectPageExtras>>} frames
 * @returns {Array<PageAttachment>}
 */
function listAttachments (frames) {
  const byUrl = new Map();

  for (const [frameId, extras] of [...frames].sort(([left], [right]) => left - right)) {
    const frameOrigin = extras.origin ?? 'null';
    const entries = [
      ...(extras.files ?? []).map((file) => ({ url: file.href, name: attachmentName(file.text, file.href), kind: 'file', frameId, frameOrigin })),
      ...(extras.images ?? []).filter((image) => /^https?:/.test(image.src)).map((image) => ({ url: image.src, name: attachmentName(image.alt, image.src), kind: 'image', frameId, frameOrigin })),
    ];
    for (const entry of entries) {
      const existing = byUrl.get(entry.url);
      if (!existing || (!matchesFrameOrigin(existing) && matchesFrameOrigin(entry))) {
        byUrl.set(entry.url, entry);
      }
    }
  }

  return [...byUrl.values()];
}

/**
 * Keep the attachment list of a tab, read at once and read again where a frame was still loading.
 * @param {chrome.tabs.Tab} tab
 * @param {AbortSignal} signal
 * @returns {Promise<{ find: (url: string) => PageAttachment | undefined, settle: (url: string) => Promise<void>, offered: boolean }>}
 */
async function openList (tab, signal) {
  const frames = new Map();
  let attachments = [];
  let answered = false;
  let deadline = 0;
  const add = (results) => {
    for (const { frameId = 0, result } of results) {
      if (result) {
        frames.set(frameId, result);
      }
    }
    attachments = listAttachments(frames);
  };
  const find = (url) => attachments.find((entry) => entry.url === url);
  const everyFrame = readFrames(tab.id, { allFrames: true }, { injectImmediately: true }).then((results) => {
    answered = true;
    add(results);
  });
  const topFrame = sleep(BUSY_FRAME_MS).then(async () => {
    if (!answered) {
      add(await readFrames(tab.id, { frameIds: [0] }, { injectImmediately: true }));
    }
  });

  /**
   * Read one frame once it is parsed, and once more when its first document gave way to another meanwhile.
   * @param {number} frameId
   * @returns {Promise<void>}
   */
  const readParsed = async (frameId) => {
    const read = () => readFrames(tab.id, { frameIds: [frameId] });
    const [injection] = await read();
    add(injection?.result ? [injection] : await read());
  };

  /**
   * Read frames again once they are parsed, until one brings what is looked for, the time is up or the user stops.
   * @param {Array<number>} frameIds
   * @param {number} timeout
   * @param {() => boolean} isFound
   * @returns {Promise<boolean>} true when every frame answered in time
   */
  const readAgain = (frameIds, timeout, isFound) => new Promise((resolve) => {
    const giveUp = () => finish(false);
    const timer = setTimeout(giveUp, timeout);
    const finish = (isComplete) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', giveUp);
      resolve(isComplete);
    };
    signal.addEventListener('abort', giveUp, { once: true });
    const reads = [everyFrame, ...frameIds.map(readParsed)];
    for (const read of reads) {
      read.then(() => isFound() && finish(true));
    }
    Promise.all(reads).then(() => finish(true));
  });

  await Promise.race([everyFrame, topFrame]);
  const unparsed = [...frames.keys()].filter((frameId) => frameId !== 0 || tab.status === 'loading');
  const hasAny = () => attachments.length > 0;
  const complete = hasAny() || (answered && unparsed.length === 0) || await readAgain(unparsed, READY_FRAME_MS, hasAny);

  return {
    find,
    offered: hasAny() || !complete,
    settle: async (url) => {
      const isReachable = () => Boolean(find(url)) && matchesFrameOrigin(find(url));
      const { origin } = URL.canParse(url) ? new URL(url) : {};
      const frameIds = [...frames].filter(([, extras]) => origin && (extras.origin === origin || extras.url === 'about:blank')).map(([frameId]) => frameId);
      if (!isReachable()) {
        deadline ||= Date.now() + LATE_FRAME_MS;
        await readAgain(frameIds, Math.max(READY_FRAME_MS, deadline - Date.now()), isReachable);
      }
    },
  };
}

/**
 * Download a same-origin resource through the exact frame that listed it, with no extension-context fallback.
 * @param {number} tabId
 * @param {PageAttachment} entry
 * @returns {Promise<{ blob?: Blob, error?: string }>}
 */
async function download (tabId, entry) {
  if (!entry.frameOrigin || entry.frameOrigin === 'null') {
    return { error: 'the page origin is sandboxed' };
  }
  try {
    if (new URL(entry.url).origin !== entry.frameOrigin) {
      return { error: 'the file is on another origin' };
    }
  } catch {
    return { error: 'invalid URL' };
  }
  const [injection] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [entry.frameId] }, func: fetchPageResource, args: [entry.url, MAX_BYTES, entry.frameOrigin] }).catch((error) => [{ result: { error: error.message } }]);
  const fromTab = injection?.result ?? { error: 'the page did not answer' };
  if (fromTab.dataUrl) {
    return { blob: await (await fetch(fromTab.dataUrl)).blob() };
  }

  return { error: fromTab.error };
}

/**
 * Turn a downloaded resource into tool output: the file's text, or the image as a block the model can see.
 * @param {PageAttachment} entry
 * @param {Blob} blob
 * @returns {Promise<AttachmentResult>}
 */
async function readDownloaded (entry, blob) {
  const name = /\.[a-z0-9]{2,5}$/i.test(entry.name) || !blob.type.startsWith('image/') ? entry.name : `${entry.name}.${blob.type.split('/')[1]}`;
  let item;
  try {
    item = await readFileItem(new File([blob], name, { type: blob.type }));
  } catch (error) {
    return { text: `Margin downloaded ${entry.name} but could not read it: ${error.message}`, failed: true };
  }
  if (item.image) {
    return { text: `The image ${entry.name} is attached for you to look at.`, images: [{ type: 'image', source: { type: 'base64', media_type: item.image.mediaType, data: item.image.data } }] };
  }
  const cut = item.text.length > MAX_RESULT_CHARS || item.truncated;

  return { text: `File: ${entry.name}${cut ? ' (cut to fit the size limit)' : ''}\n\n${item.text.slice(0, MAX_RESULT_CHARS)}` };
}

/**
 * Offer the files and images of the active tab for one turn; calls refuse any address the page does not list.
 * A frame still loading never holds the turn: the call that names one of its files waits for it instead.
 * @param {AbortSignal} signal
 * @returns {Promise<{ tool: object, call: (args: Record<string, unknown>) => Promise<AttachmentResult>, labelOf: (args: Record<string, unknown>) => string } | null>}
 */
export async function openPageAttachments (signal) {
  const tab = await getActiveTab().catch(() => null);
  const list = tab ? await openList(tab, signal) : null;
  if (!list?.offered) {
    return null;
  }
  let imagesSent = 0;
  const urlOf = (args) => String(args?.url ?? '').trim();
  const hasMoved = async () => (await chrome.tabs.get(tab.id).catch(() => null))?.url !== tab.url;

  return {
    tool: {
      type: 'function',
      function: {
        name: ATTACHMENT_TOOL_NAME,
        description: 'Read a file (PDF, Word, text, CSV, JSON) or look at an image that the open page links to. Pass the exact URL from the "Linked files" or "Images on the page" list.',
        parameters: { type: 'object', properties: { url: { type: 'string', description: 'The exact URL from the list.' } }, required: ['url'] },
      },
    },
    labelOf: (args) => list.find(urlOf(args))?.name ?? ATTACHMENT_TOOL_NAME,
    call: async (args) => {
      if (!await hasMoved()) {
        await list.settle(urlOf(args));
      }
      const entry = list.find(urlOf(args));
      if (!entry) {
        return { text: 'This URL is not in the page\'s list of files and images, so Margin did not fetch it. Use a URL from the list exactly as written.', failed: true };
      }
      if (await hasMoved()) {
        return { text: 'The page changed since this turn started, so Margin did not fetch the attachment.', failed: true };
      }
      if (entry.kind === 'image' && imagesSent >= MAX_IMAGES) {
        return { text: `You have already looked at ${MAX_IMAGES} images this turn, which is the limit.`, failed: true };
      }
      const { blob, error } = await download(tab.id, entry);
      if (!blob) {
        return { text: `Margin could not download ${entry.name} (${error}). The file may sit on another domain or need a sign-in, so ask the user to download it and drop it into the chat.`, failed: true };
      }
      const result = await readDownloaded(entry, blob);
      imagesSent += result.images?.length ?? 0;

      return result;
    },
  };
}
