import { t } from './i18n.js';
import { controlOverlay } from './overlay.js';
import { hiddenTabError, isPermissionError, withSiteAccess } from './permissions.js';
import { queryPageTab, sourceTabId } from './source-tab.js';
import {
  collectDesignSignals,
  readArticle,
  readYouTubeFromPlayer,
  readYouTubeFromTranscriptPanel,
} from './extractors.js';

const MAX_BODY_CHARS = 600000;

/**
 * Return the tab the panel reads: the one it was opened from, else the active tab of its window.
 * @returns {Promise<chrome.tabs.Tab>}
 */
export async function getActiveTab () {
  const tab = await queryPageTab();
  if (tab?.id && tab.url === undefined) {
    throw hiddenTabError();
  }
  if (!tab?.id || !/^https?:/.test(tab.url ?? '')) {
    throw new Error(t('error.notWebTab'));
  }

  return tab;
}

/**
 * Run a self-contained function in the tab and return its result.
 * @param {number} tabId
 * @param {Function} func
 * @param {'MAIN' | 'ISOLATED'} world
 * @returns {Promise<any>}
 */
async function runInTab (tabId, func, world = 'ISOLATED') {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func, world });

  return injection?.result;
}

/**
 * Cap the body length and report whether it was cut.
 * @param {string} body
 * @returns {{ body: string, truncated: boolean }}
 */
function capBody (body) {
  if (body.length <= MAX_BODY_CHARS) {
    return { body, truncated: false };
  }

  return { body: body.slice(0, MAX_BODY_CHARS), truncated: true };
}

/**
 * Read a YouTube watch page as transcript material.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<object>}
 */
async function readYouTube (tab) {
  const video = await runInTab(tab.id, readYouTubeFromPlayer, 'MAIN');
  let transcript = video?.transcript;
  let source = video?.source ?? 'none';

  if (!transcript) {
    transcript = await runInTab(tab.id, readYouTubeFromTranscriptPanel, 'MAIN');
    source = transcript ? 'transcript-panel' : `${source}, transcript-panel-empty`;
  }
  if (!transcript) {
    throw Object.assign(new Error(t('error.noTranscript')), { detail: t('error.transcriptSources', { source }) });
  }

  const body = [
    `Channel: ${video.channel}`,
    `Description: ${video.description}`,
    '',
    'Transcript:',
    transcript,
  ].join('\n');

  return { kind: 'youtube-transcript', title: video.title, url: tab.url, source, ...capBody(body) };
}

/**
 * Read a regular page as article material, preferring the user's selection.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<object>}
 */
async function readPage (tab) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['readability.js'] });
  const article = await runInTab(tab.id, readArticle);
  const framed = article.selection.length > 40 ? null : await readLargestFrame(tab.id, article.text.length);
  const usesSelection = !framed && article.selection.length > 40;
  const text = framed?.text ?? (usesSelection ? article.selection : article.text);
  const byline = framed ? framed.byline : article.byline;
  const body = byline ? `Byline: ${byline}\n\n${text}` : text;

  return {
    kind: usesSelection ? 'selection' : 'article',
    title: article.title || framed?.title,
    url: tab.url,
    source: framed ? `iframe ${framed.origin}, ${framed.source}` : usesSelection ? 'selection' : article.source,
    ...capBody(body),
  };
}

/**
 * Read every embedded frame and return the one with the most text, when it holds clearly more than the page itself.
 * Apps such as Claude artifacts or Notion embeds show their content in a cross-origin iframe the top page cannot see.
 * @param {number} tabId
 * @param {number} topLength
 * @returns {Promise<{ text: string, byline: string, title: string, source: string, origin: string } | null>}
 */
async function readLargestFrame (tabId, topLength) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['readability.js'] });
    const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: readArticle });
    const best = results
      .filter((injection) => injection.frameId !== 0 && injection.result?.text)
      .sort((a, b) => b.result.text.length - a.result.text.length)[0];
    if (!best || best.result.text.length < Math.max(400, topLength * 1.5)) {
      return null;
    }

    return { ...best.result, origin: URL.canParse(best.result.url) ? new URL(best.result.url).origin : 'unknown' };
  } catch {
    return null;
  }
}

/**
 * Screenshot the visible viewport with the in-page sidebar hidden for that moment.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<string>}
 */
async function captureWithoutOverlay (tab) {
  const setOverlay = (action) => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [action] });
  await setOverlay('capture-hide');
  try {
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 75 });
  } finally {
    await setOverlay('capture-show');
  }
}

/**
 * Collect design signals and a screenshot of the visible viewport.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<object>}
 */
async function readDesign (tab) {
  const signals = await runInTab(tab.id, collectDesignSignals);
  const screenshot = await captureIfAllowed(tab);

  return {
    kind: 'design-signals',
    title: signals.title,
    url: tab.url,
    source: `${signals.sampledElements} elements, ${signals.variables.length} CSS variables`,
    body: JSON.stringify(signals, null, 1),
    truncated: false,
    ...(screenshot ? { screenshotBase64: screenshot.split(',')[1] } : {}),
  };
}

/**
 * Screenshot the viewport, or return null when Chrome allows reading the site but not capturing it.
 * A site grant covers scripts only, so capturing needs the shortcut's one-tab grant or access to every site.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<string | null>}
 */
async function captureIfAllowed (tab) {
  if (sourceTabId !== null) {
    return null;
  }
  try {
    return await captureWithoutOverlay(tab);
  } catch (error) {
    if (isPermissionError(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Read any web tab of this window as page or transcript material, for @ mentions.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<object>}
 */
export async function readTabMaterial (tab) {
  if (tab.discarded) {
    throw new Error(t('error.tabAsleep'));
  }

  return withSiteAccess(tab.url, () => (/^https:\/\/(www\.|m\.)?youtube\.com\/(watch|live\/|shorts\/)/.test(tab.url) ? readYouTube(tab) : readPage(tab)));
}

/**
 * Gather the page material a skill needs from the active tab.
 * @param {'page' | 'page-screenshot' | 'design'} needs
 * @returns {Promise<object>}
 */
export async function gatherMaterial (needs = 'page') {
  const tab = await getActiveTab();

  return withSiteAccess(tab.url, async () => {
    if (needs === 'design') {
      return readDesign(tab);
    }
    const material = /^https:\/\/(www\.|m\.)?youtube\.com\/(watch|live\/|shorts\/)/.test(tab.url) ? await readYouTube(tab) : await readPage(tab);
    const screenshot = needs === 'page-screenshot' ? await captureIfAllowed(tab) : null;

    return screenshot ? { ...material, screenshotBase64: screenshot.split(',')[1] } : material;
  });
}
