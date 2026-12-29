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
import { collectPageExtras } from './page-extras.js';
import { fetchTextExport, googleExport } from './google-export.js';
import { collectVirtualLists } from './page-lists.js';
import { expandHiddenComments, expandTruncatedText } from './page-expand.js';
import { formatPageExtras } from './page-sections.js';
import { isLoaded, measureView } from './page-scripts.js';
import { untilStopped } from './until-stopped.js';
import { readYouTubeComments } from './youtube-comments.js';

const MAX_BODY_CHARS = 600000;
const READER = Object.freeze({ files: ['readability.js'] });
const PAGE_LOAD_MS = 5000;
const FRAMES_LOAD_MS = 2000;
const MAIN_FRAME_LOAD_MS = 6000;
const MAIN_FRAME_CHECK_MS = 100;
const UNMEASURED_FRAME = -1;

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
 * Run scripts in a tab once its frames are loaded, or as they are when loading takes longer than the page and its frames each may take.
 * A frame that fills half the view, or any in a frameset, gets more time, since what the user came to read may sit there. Every call rejects once the user stopped.
 * @param {number} tabId
 * @param {AbortSignal} [signal]
 * @returns {{ run: (script: object, allFrames?: boolean) => Promise<Array<chrome.scripting.InjectionResult>>, lateFrames: () => Set<number> | null }} lateFrames names the frames still loading when the time ran out
 */
function openPage (tabId, signal) {
  const timeLeft = { page: PAGE_LOAD_MS, frames: FRAMES_LOAD_MS };
  let late = null;
  const execute = (script, allFrames, injectImmediately) => {
    signal?.throwIfAborted();

    return chrome.scripting.executeScript({ ...script, target: { tabId, allFrames }, injectImmediately });
  };
  const waitForMainFrame = async () => {
    const deadline = Date.now() + MAIN_FRAME_LOAD_MS;
    for (;;) {
      const views = await execute({ func: measureView }, true, true);
      const minArea = views.find(({ frameId }) => frameId === 0)?.result?.mainFrameArea ?? Infinity;
      const loading = views.filter(({ result }) => result?.loading);
      late = new Set(loading.map(({ frameId }) => frameId));
      if (!loading.some(({ frameId, result }) => frameId !== 0 && result.area >= minArea) || Date.now() >= deadline) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, MAIN_FRAME_CHECK_MS));
    }
  };
  const run = async (script, allFrames = false) => {
    const scope = allFrames ? 'frames' : 'page';
    if (timeLeft[scope] > 0) {
      const startedAt = Date.now();
      const { promise: timeout, resolve } = Promise.withResolvers();
      const timer = setTimeout(resolve, timeLeft[scope]);
      const loaded = await Promise.race([execute({ func: isLoaded }, allFrames, false), timeout]).finally(() => clearTimeout(timer));
      timeLeft[scope] = loaded ? Math.max(0, timeLeft[scope] - (Date.now() - startedAt)) : 0;
      if (!loaded && allFrames) {
        late = new Set([UNMEASURED_FRAME]);
        await waitForMainFrame().catch(() => {});
      }
    }

    return execute(script, allFrames, true);
  };

  return { run, lateFrames: () => late };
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

  const { comments } = await runInTab(tab.id, readYouTubeComments).catch(() => ({ comments: [] }));
  const commentLines = comments.map((comment, index) => `[${index + 1}] ${comment.replace(/\n/g, '\n    ')}`);
  const body = [
    `Channel: ${video.channel}`,
    `Description: ${video.description}`,
    '',
    'Transcript:',
    transcript,
    ...(commentLines.length ? ['', `## Comments (${commentLines.length})`, ...commentLines] : []),
  ].join('\n');

  return { kind: 'youtube-transcript', title: video.title, url: tab.url, source: commentLines.length ? `${source}, ${commentLines.length} comments` : source, ...capBody(body) };
}

/**
 * Read a regular page as article material plus what Readability drops, preferring the user's selection.
 * @param {chrome.tabs.Tab} tab
 * @param {AbortSignal} [signal]
 * @returns {Promise<object>}
 */
async function readPage (tab, signal) {
  const page = openPage(tab.id, signal);
  await page.run(READER);
  const [{ result: article }] = await page.run({ func: readArticle });
  if (article.selection.length > 40) {
    return { kind: 'selection', title: article.title, url: tab.url, source: 'selection', ...capBody(article.selection) };
  }
  const exported = await readGoogleExport(tab, page);
  if (exported) {
    return { kind: 'article', title: article.title, url: tab.url, ...exported };
  }
  const opened = await page.run({ func: expandTruncatedText }, true)
    .then((results) => results.reduce((sum, injection) => sum + (injection.result ?? 0), 0))
    .catch(() => 0);
  const answered = await readFrames(page);
  const frames = answered.filter((frame) => frame.frameId === 0 || frame.article?.area > 0);
  const top = frames.find((frame) => frame.frameId === 0)?.article ?? article;
  const framed = largestFrame(frames, top.text.length);
  const text = framed?.article.text ?? top.text;
  const byline = framed ? framed.article.byline : top.byline;
  const expanded = opened + frames.reduce((sum, frame) => sum + frame.expanded, 0);
  const sections = formatPageExtras(frames.map((frame) => frame.extras).filter(Boolean), { mainText: text, mainUrl: framed?.article.url ?? '' });
  const late = page.lateFrames();
  const isPartial = late !== null && (late.has(framed?.frameId ?? 0)
    || frames.some((frame) => frame.extras?.loadingOrigin !== '')
    || [...late].some((frameId) => !answered.some((frame) => frame.frameId === frameId && frame.article)));
  const extras = [isPartial ? '(This page or a frame in it was still loading, so some of its text may be missing or cut.)' : '', expanded ? `(Margin expanded ${expanded} "show more" controls on the page before reading.)` : '', sections].filter(Boolean).join('\n\n');
  const main = byline ? `Byline: ${byline}\n\n${text}` : text;
  const mainBudget = Math.max(MAX_BODY_CHARS / 2, MAX_BODY_CHARS - extras.length - 2);
  const cut = main.length > mainBudget;
  const body = [cut ? main.slice(0, mainBudget) : main, extras].filter(Boolean).join('\n\n');

  return {
    kind: 'article',
    title: article.title || framed?.article.title,
    url: tab.url,
    source: [framed ? `iframe ${new URL(framed.article.url).origin}, ${framed.article.source}` : article.source, expanded ? `expanded ${expanded}` : ''].filter(Boolean).join(', '),
    ...capBody(body),
    ...(cut || isPartial ? { truncated: true } : {}),
  };
}

/**
 * Read a Google Docs, Sheets or Slides file through its text export, or return null when the page is not one or the export fails.
 * @param {chrome.tabs.Tab} tab
 * @param {ReturnType<typeof openPage>} page
 * @returns {Promise<{ source: string, body: string, truncated: boolean } | null>}
 */
async function readGoogleExport (tab, page) {
  const target = googleExport(tab.url);
  if (!target) {
    return null;
  }
  const [injection] = await page.run({ func: fetchTextExport, args: [target.url] }).catch(() => []);
  const text = injection?.result?.text?.trim();

  return text ? { source: `${target.kind} export`, ...capBody(text) } : null;
}

/**
 * Read every frame's article and extras, falling back to the top frame alone when frames refuse injection.
 * @param {ReturnType<typeof openPage>} page
 * @returns {Promise<Array<{ frameId: number, article: object | null, extras: object | null, expanded: number }>>}
 */
async function readFrames (page) {
  const run = async (allFrames) => {
    await page.run(READER, allFrames);
    const articles = await page.run({ func: readArticle }, allFrames);
    const expansions = await page.run({ func: expandHiddenComments }, allFrames).catch(() => []);
    const extras = await page.run({ func: collectPageExtras }, allFrames);
    const lists = await page.run({ func: collectVirtualLists }, allFrames).catch(() => []);
    const listsByFrame = new Map(lists.map((injection) => [injection.frameId, injection.result ?? []]));
    const extrasByFrame = new Map(extras.map((injection) => [injection.frameId, injection.result && { ...injection.result, lists: listsByFrame.get(injection.frameId) ?? [] }]));
    const expandedByFrame = new Map(expansions.map((injection) => [injection.frameId, injection.result?.clicked ?? 0]));

    return articles
      .map((injection) => ({ frameId: injection.frameId, article: injection.result ?? null, extras: extrasByFrame.get(injection.frameId) ?? null, expanded: expandedByFrame.get(injection.frameId) ?? 0 }))
      .sort((left, right) => left.frameId - right.frameId);
  };
  try {
    return await run(true);
  } catch {
    return run(false).catch(() => []);
  }
}

/**
 * Return the embedded frame with the most text when it holds clearly more than the page itself.
 * Apps such as Claude artifacts or Notion embeds show their content in a cross-origin iframe the top page cannot see.
 * @param {Array<{ frameId: number, article: object | null }>} frames
 * @param {number} topLength
 * @returns {{ frameId: number, article: object } | null}
 */
function largestFrame (frames, topLength) {
  const best = frames
    .filter((frame) => frame.frameId !== 0 && frame.article?.text && URL.canParse(frame.article.url))
    .sort((left, right) => right.article.text.length - left.article.text.length)[0];

  return best && best.article.text.length >= Math.max(400, topLength * 1.5) ? best : null;
}

/**
 * Screenshot the visible viewport with the in-page sidebar hidden for that moment.
 * @param {chrome.tabs.Tab} tab
 * @param {AbortSignal} signal
 * @returns {Promise<string>}
 */
async function captureWithoutOverlay (tab, signal) {
  const setOverlay = (action) => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: [action], injectImmediately: true });
  signal.throwIfAborted();
  try {
    await setOverlay('capture-hide');
    signal.throwIfAborted();

    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 75 });
  } finally {
    await setOverlay('capture-show');
  }
}

/**
 * Collect design signals and a screenshot of the visible viewport.
 * @param {chrome.tabs.Tab} tab
 * @param {AbortSignal} signal
 * @returns {Promise<object>}
 */
async function readDesign (tab, signal) {
  const signals = await runInTab(tab.id, collectDesignSignals);
  const screenshot = await captureIfAllowed(tab, signal);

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
 * @param {AbortSignal} signal
 * @returns {Promise<string | null>}
 */
async function captureIfAllowed (tab, signal) {
  if (sourceTabId !== null) {
    return null;
  }
  try {
    return await captureWithoutOverlay(tab, signal);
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
 * Read the active tab the way a skill or question needs it.
 * @param {'page' | 'page-screenshot' | 'design'} needs
 * @param {AbortSignal} signal
 * @returns {Promise<object>}
 */
async function readMaterial (needs, signal) {
  const tab = await getActiveTab();

  return withSiteAccess(tab.url, async () => {
    if (needs === 'design') {
      return readDesign(tab, signal);
    }
    const material = /^https:\/\/(www\.|m\.)?youtube\.com\/(watch|live\/|shorts\/)/.test(tab.url) ? await readYouTube(tab) : await readPage(tab, signal);
    const screenshot = needs === 'page-screenshot' ? await captureIfAllowed(tab, signal) : null;

    return screenshot ? { ...material, screenshotBase64: screenshot.split(',')[1] } : material;
  });
}

/**
 * Gather the page material a skill or question needs from the active tab, rejecting the moment the user stops.
 * @param {'page' | 'page-screenshot' | 'design'} needs
 * @param {AbortSignal} signal
 * @returns {Promise<object>}
 */
export function gatherMaterial (needs, signal) {
  return untilStopped(readMaterial(needs, signal), signal);
}
