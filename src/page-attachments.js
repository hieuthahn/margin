import { MAX_IMAGES, readFileItem } from './context-items.js';
import { getActiveTab } from './page-context.js';
import { collectPageExtras, fetchPageResource } from './page-extras.js';

export const ATTACHMENT_TOOL_NAME = 'read_page_attachment';
export const ATTACHMENT_TOOL_RULE = `You can call ${ATTACHMENT_TOOL_NAME} with a URL listed under "Linked files" or "Images on the page" in <page_content> to read that file's text or see that image. Call it when the answer depends on an attachment, one URL per call.`;

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_RESULT_CHARS = 100000;

/**
 * @typedef {{ url: string, name: string, kind: 'file' | 'image', frameId: number, frameOrigin: string }} PageAttachment
 * @typedef {{ text: string, images?: Array<object>, failed?: boolean }} AttachmentResult
 */

/**
 * Classify a dotted IPv4 address by its network reachability tier.
 * @param {number} first
 * @param {number} second
 * @returns {'forbidden' | 'loopback' | 'private' | 'public'}
 */
function ipv4Space (first, second) {
  if (first === 0 || (first === 169 && second === 254)) {
    return 'forbidden';
  }
  if (first === 127) {
    return 'loopback';
  }
  if (first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) || (first === 100 && second >= 64 && second <= 127)) {
    return 'private';
  }

  return 'public';
}

/**
 * Classify a URL hostname into forbidden (link-local/unspecified/metadata), loopback, private or public space.
 * @param {string} hostname
 * @returns {'forbidden' | 'loopback' | 'private' | 'public'}
 */
function hostSpace (hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/\.+$/, '');
  if (!host) {
    return 'forbidden';
  }
  if (host.startsWith('[') && host.endsWith(']')) {
    const ip = host.slice(1, -1);
    if (ip === '::1') {
      return 'loopback';
    }
    if (ip === '::' || /^fe[89ab][0-9a-f]?:/.test(ip)) {
      return 'forbidden';
    }
    const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const high = Number.parseInt(mappedHex[1], 16);

      return ipv4Space(high >> 8, high & 255);
    }
    const mappedDot = ip.match(/^::ffff:(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (mappedDot) {
      return ipv4Space(Number(mappedDot[1]), Number(mappedDot[2]));
    }

    return /^f[cd][0-9a-f]{2}:/.test(ip) ? 'private' : 'public';
  }
  const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    return ipv4Space(Number(ipv4[1]), Number(ipv4[2]));
  }
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return 'loopback';
  }
  if (host === 'metadata.google.internal' || host === 'metadata') {
    return 'forbidden';
  }

  return !host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa') ? 'private' : 'public';
}

/**
 * Decide whether Margin's extension-context fallback may fetch a URL for the frame that listed it.
 * @param {string} url
 * @param {string} frameOrigin
 * @returns {{ credentials: 'include' | 'omit' } | null}
 */
function fallbackPolicy (url, frameOrigin) {
  if (!frameOrigin || frameOrigin === 'null') {
    return null;
  }
  let target;
  let frame;
  try {
    target = new URL(url);
    frame = new URL(frameOrigin);
  } catch {
    return null;
  }
  const targetSpace = hostSpace(target.hostname);
  if (targetSpace === 'forbidden') {
    return null;
  }
  if (target.origin === frame.origin) {
    return { credentials: 'include' };
  }
  const frameSpace = hostSpace(frame.hostname);
  if (targetSpace === 'loopback' && frameSpace !== 'loopback') {
    return null;
  }
  if (targetSpace === 'private' && frameSpace !== 'private') {
    return null;
  }

  return { credentials: 'omit' };
}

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
 * List the files and images every frame of the tab shows, which is all the tool may fetch.
 * @param {number} tabId
 * @returns {Promise<Array<PageAttachment>>}
 */
async function listAttachments (tabId) {
  const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: collectPageExtras }).catch(() => []);
  const ordered = [...results].sort((left, right) => (left.frameId ?? 0) - (right.frameId ?? 0));
  const seen = new Set();

  return ordered.flatMap((injection) => {
    const frameId = injection.frameId ?? 0;
    const frameOrigin = injection.result?.origin ?? 'null';

    return [
      ...(injection.result?.files ?? []).map((file) => ({ url: file.href, name: attachmentName(file.text, file.href), kind: 'file', frameId, frameOrigin })),
      ...(injection.result?.images ?? []).filter((image) => /^https?:/.test(image.src)).map((image) => ({ url: image.src, name: attachmentName(image.alt, image.src), kind: 'image', frameId, frameOrigin })),
    ];
  }).filter((entry) => !seen.has(entry.url) && seen.add(entry.url));
}

/**
 * Download a resource through the listing frame first, then from Margin under the frame's security origin without following redirects.
 * @param {number} tabId
 * @param {PageAttachment} entry
 * @returns {Promise<{ blob?: Blob, error?: string }>}
 */
async function download (tabId, entry) {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [entry.frameId] }, func: fetchPageResource, args: [entry.url, MAX_BYTES] }).catch((error) => [{ result: { error: error.message } }]);
  const fromTab = injection?.result ?? { error: 'the page did not answer' };
  if (fromTab.dataUrl) {
    return { blob: await (await fetch(fromTab.dataUrl)).blob() };
  }
  const policy = fallbackPolicy(entry.url, entry.frameOrigin);
  if (!policy) {
    return { error: fromTab.error };
  }
  try {
    const response = await fetch(entry.url, { credentials: policy.credentials, redirect: 'manual' });
    if (!response.ok) {
      return { error: fromTab.error };
    }
    const blob = await response.blob();

    return blob.size > MAX_BYTES ? { error: `the file is larger than ${MAX_BYTES / 1048576} MB` } : { blob };
  } catch {
    return { error: fromTab.error };
  }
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
 * @returns {Promise<{ tool: object, call: (args: Record<string, unknown>) => Promise<AttachmentResult>, labelOf: (args: Record<string, unknown>) => string } | null>}
 */
export async function openPageAttachments () {
  const tab = await getActiveTab().catch(() => null);
  const attachments = tab ? await listAttachments(tab.id) : [];
  if (attachments.length === 0) {
    return null;
  }
  let imagesSent = 0;
  const find = (args) => attachments.find((entry) => entry.url === String(args?.url ?? '').trim());

  return {
    tool: {
      type: 'function',
      function: {
        name: ATTACHMENT_TOOL_NAME,
        description: 'Read a file (PDF, Word, text, CSV, JSON) or look at an image that the open page links to. Pass the exact URL from the "Linked files" or "Images on the page" list.',
        parameters: { type: 'object', properties: { url: { type: 'string', description: 'The exact URL from the list.' } }, required: ['url'] },
      },
    },
    labelOf: (args) => find(args)?.name ?? ATTACHMENT_TOOL_NAME,
    call: async (args) => {
      const entry = find(args);
      if (!entry) {
        return { text: 'This URL is not in the page\'s list of files and images, so Margin did not fetch it. Use a URL from the list exactly as written.', failed: true };
      }
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (current?.url !== tab.url) {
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
