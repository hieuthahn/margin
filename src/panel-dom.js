import { claimPanelToken, mintPanelToken } from './panel-token.js';
import { sourceTabId } from './source-tab.js';

export const loadMarkdown = () => import('./markdown.js');
export const STICKY_THRESHOLD_PX = 48;
export const MARKDOWN_HINT = /[*_`~#>|[]|^\s*(?:[-+]|\d+\.)\s/m;
export const panelParams = new URLSearchParams(location.search);
export const embedded = panelParams.has('embedded');
export const tabPanel = !embedded && sourceTabId !== null;
const tabParam = panelParams.get('tab');
export const boundTab = sourceTabId ?? (tabParam && Number.isInteger(Number(tabParam)) ? Number(tabParam) : null);
export const sidePanel = !embedded && sourceTabId === null && boundTab !== null;
export const resumeKeyPromise = Promise.resolve(boundTab === null ? null : `overlayConversation:${boundTab}`);
let hostPort = null;
let frameToken = null;
const { promise: tokenArrived, resolve: receiveToken } = Promise.withResolvers();
const hostHandlers = new Map();
const framed = window.parent !== window;
if (framed) {
  window.addEventListener('message', (event) => {
    if (!hostPort && event.source === window.parent && event.data?.type === 'margin:port' && event.ports[0]) {
      [hostPort] = event.ports;
      receiveToken(event.data.token);
      hostPort.onmessage = ({ data }) => hostHandlers.get(data?.type)?.(data);
      hostPort.postMessage({ type: 'margin:port-ack' });
    }
  });
}

/**
 * Tell whether the panel may move the focus to itself: one that comes back after a navigation leaves it with what the user is doing in the page.
 * @returns {boolean}
 */
export const mayTakeFocus = () => !panelParams.has('restored') || document.hasFocus();

const frameTab = Number(panelParams.get('tab'));
if (framed) {
  // A page can read the address of a frame it navigates away from, so the token comes in a message only this origin receives.
  const held = document.createDocumentFragment();
  held.append(...document.body.childNodes);
  frameToken = await tokenArrived;
  if (!await claimPanelToken(frameToken, frameTab)) {
    throw new Error('Margin runs inside a page only when Margin itself frames it.');
  }
  document.body.append(held);
}

/**
 * Re-arm this frame's token before a reload, since loading spent it.
 * @returns {Promise<void>}
 */
export async function rearmFrameToken () {
  if (framed) {
    await mintPanelToken(frameTab, frameToken);
  }
}

/**
 * Tell the in-page sidebar something over its private channel, never through the page window.
 * @param {{ type: string }} message
 */
export function postToHost (message) {
  hostPort?.postMessage(message);
}

/**
 * Handle one message type the in-page sidebar sends over its private channel.
 * @param {string} type
 * @param {(data: object) => void} handler
 */
export function onHostMessage (type, handler) {
  hostHandlers.set(type, handler);
}
export const chatView = document.getElementById('chat-view');
export const historyView = document.getElementById('history-view');
export const settingsView = document.getElementById('settings-view');
export const settingsFrame = document.getElementById('settings-frame');
export const optionsButton = document.getElementById('open-options');
export const historyToggle = document.getElementById('toggle-history');
export const historyList = document.getElementById('history-list');
export const historySearch = document.getElementById('history-search');
export const thread = document.getElementById('thread');
export const emptyHint = document.getElementById('empty');
export const toolTips = document.getElementById('tool-tips');
export const tipsPill = document.getElementById('tips-pill');
export const TIPS_COLLAPSE_MS = 320;
export const TIPS_EXPAND_MS = 280;
export const EASE_DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const onboardRoot = document.getElementById('onboard');
export const shortcutNotice = document.getElementById('shortcut-notice');
export const roleAsk = document.getElementById('role-ask');
export const jumpButton = document.getElementById('jump');
export const pageChip = document.getElementById('page-chip');
export const pageChipLabel = document.getElementById('page-chip-label');
export const composer = document.getElementById('composer');
export const chatBack = document.getElementById('chat-back');
export const sendButton = document.getElementById('send');
export const presetNav = document.getElementById('presets');
export const slashMenu = document.getElementById('slash-menu');
export const queueList = document.getElementById('queue');
export const readOnlyBar = document.getElementById('readonly-bar');
export const claimButton = document.getElementById('claim-here');
export const contextList = document.getElementById('context-chips');
export const PAGE_CHIP_ID = 'active-page';
export const fileInput = document.getElementById('attach-input');
export const micButton = document.getElementById('mic');
export const toolsChip = document.getElementById('tools-chip');
export const toolsPop = document.getElementById('tools-pop');
export const usageChip = document.getElementById('usage');
export const usagePop = document.getElementById('usage-pop');
export const moreChip = document.getElementById('more-chip');
export const messageOfElement = new WeakMap();
export const itemsOfMessage = new WeakMap();
export const noticedTools = new Set();
export const replyRecords = new WeakMap();
export const queue = [];
export const errorRetries = new WeakMap();
export const errorFixes = new WeakMap();
export const contextItems = [];
export const TAB_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M8 4v5"/></svg>';
export const REWIND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';
export const COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
export const TABLE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M3 15h18"/><path d="M10 4v16"/></svg>';
export const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12"/><path d="m8 7 4-4 4 4"/><path d="M8 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2"/></svg>';
export const EDIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.4 3.6a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
export const STOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
export const TOOL_ICON = '<svg class="tools-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/></svg>';
export const POINTER_ICON = '<svg class="tools-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m4 4 7 17 2.5-7.5L21 11z"/></svg>';
export const SETTINGS_ICON = '<svg class="tools-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10"/><path d="M18 6h2"/><circle cx="16" cy="6" r="2"/><path d="M4 12h2"/><path d="M10 12h10"/><circle cx="8" cy="12" r="2"/><path d="M4 18h10"/><path d="M18 18h2"/><circle cx="16" cy="18" r="2"/></svg>';
export const MAX_FAVICON_DATA = 8000;

/**
 * Pick a favicon the panel can show without fetching a URL the page chose, since that fetch tells the site the panel is open.
 * @param {string | undefined} pageUrl
 * @param {string | undefined} favIconUrl
 * @returns {string | undefined}
 */
export function faviconFor (pageUrl, favIconUrl) {
  if (favIconUrl?.startsWith('data:image/') && favIconUrl.length < MAX_FAVICON_DATA) {
    return favIconUrl;
  }
  if (!favIconUrl || !chrome.runtime.getManifest().permissions?.includes('favicon') || !/^https?:/.test(pageUrl ?? '')) {
    return undefined;
  }
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', '32');

  return url.href;
}
export const GLOBE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/></svg>';
export const CHECK_ICON = '<svg class="done-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
export const THUMB_UP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.9 14 10h5.8a2 2 0 0 1 1.9 2.6l-2.3 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.8a2 2 0 0 0 1.8-1.1L12 2a3.1 3.1 0 0 1 3 3.9Z"/></svg>';
export const THUMB_DOWN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 14V2"/><path d="M9 18.1 10 14H4.2a2 2 0 0 1-1.9-2.6l2.3-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.8a2 2 0 0 0-1.8 1.1L12 22a3.1 3.1 0 0 1-3-3.9Z"/></svg>';
export const IMAGE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 22H4a2 2 0 0 1-2-2V6"/><path d="m22 13-1.3-1.3a2.4 2.4 0 0 0-3.4 0L11 18"/><circle cx="12" cy="8" r="2"/><rect width="16" height="16" x="6" y="2" rx="2"/></svg>';
export const SPARKLE_ICON ='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.9 4.6 2.6 7.1 9.5 9.5-6.9 2.4-8.6 4.9-9.5 9.5-.9-4.6-2.6-7.1-9.5-9.5 6.9-2.4 8.6-4.9 9.5-9.5Z"/></svg>';

/**
 * Open a popover just above its chip, kept inside the panel's width.
 * @param {HTMLElement} pop
 * @param {HTMLElement} chip
 */
export function anchorAbove (pop, chip) {
  pop.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') {
      pop.style.left = `${Math.max(8, chip.getBoundingClientRect().left)}px`;
      pop.style.bottom = `${innerHeight - chip.getBoundingClientRect().top + 6}px`;
    }
  });
  pop.addEventListener('toggle', (event) => {
    if (event.newState === 'open') {
      pop.style.left = `${Math.max(8, Math.min(chip.getBoundingClientRect().left, innerWidth - pop.offsetWidth - 8))}px`;
    }
  });
}
