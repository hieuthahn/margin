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
import { readYouTubeComments } from './youtube-comments.js';
import { untilStopped } from './until-stopped.js';

const MAX_BODY_CHARS = 600000;
const TOP_FRAME_MS = 5000;
const INNER_FRAMES_MS = 2000;
const FROZEN_FRAME_MS = 2000;
const FRAMES_READ_MS = 20000;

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
 * Wait for work no longer than a limit.
 * @template T
 * @param {Promise<T>} work
 * @param {number} limitMs
 * @returns {Promise<T | undefined>} undefined when the time ran out
 */
function within (work, limitMs) {
  const late = Promise.withResolvers();
  const timer = setTimeout(late.resolve, limitMs);

  return Promise.race([work, late.promise]).finally(() => clearTimeout(timer));
}

/**
 * Run a self-contained function in the tab and return its result.
 * @param {number} tabId
 * @param {Function} func
 * @param {{ world?: 'MAIN' | 'ISOLATED', injectImmediately?: boolean }} [options] without injectImmediately the function waits until the page is parsed
 * @returns {Promise<any>}
 */
async function runInTab (tabId, func, options = {}) {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func, ...options });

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
  const video = await runInTab(tab.id, readYouTubeFromPlayer, { world: 'MAIN' });
  let transcript = video?.transcript;
  let source = video?.source ?? 'none';

  if (!transcript) {
    transcript = await runInTab(tab.id, readYouTubeFromTranscriptPanel, { world: 'MAIN' });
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
 * A frame still loading after the limit is read as far as it has arrived, so it never holds the question.
 * @param {chrome.tabs.Tab} tab
 * @param {AbortSignal} [signal]
 * @returns {Promise<object>}
 */
async function readPage (tab, signal) {
  const helper = { target: { tabId: tab.id }, files: ['readability.js'] };
  const isParsed = Boolean(await within(chrome.scripting.executeScript(helper), TOP_FRAME_MS));
  if (!isParsed) {
    await chrome.scripting.executeScript({ ...helper, injectImmediately: true });
  }
  const article = await runInTab(tab.id, readArticle, { injectImmediately: true });
  if (article.selection.length > 40) {
    return { kind: 'selection', title: article.title, url: tab.url, source: 'selection', ...capBody(article.selection) };
  }
  const exported = await readGoogleExport(tab);
  if (exported) {
    return { kind: 'article', title: article.title, url: tab.url, ...exported };
  }
  signal?.throwIfAborted();
  const opening = chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: expandTruncatedText, injectImmediately: !isParsed })
    .then((results) => results.reduce((sum, injection) => sum + (injection.result ?? 0), 0))
    .catch(() => 0);
  const opened = await within(opening, INNER_FRAMES_MS);
  const rushed = !isParsed || opened === undefined;
  signal?.throwIfAborted();
  const frames = (await readFrames(tab.id, rushed)).filter((frame) => frame.frameId === 0 || frame.article?.area > 0);
  const top = frames.find((frame) => frame.frameId === 0)?.article ?? article;
  const framed = largestFrame(frames, top.text.length);
  const text = framed?.article.text ?? top.text;
  const byline = framed ? framed.article.byline : top.byline;
  const expanded = (opened ?? 0) + frames.reduce((sum, frame) => sum + frame.expanded, 0);
  const sections = formatPageExtras(frames.map((frame) => frame.extras).filter(Boolean), { mainText: text, mainUrl: framed?.article.url ?? '' });
  const extras = [rushed ? '(This page or a frame in it was still loading, so some of its text may be missing or cut.)' : '', expanded ? `(Margin expanded ${expanded} "show more" controls on the page before reading.)` : '', sections].filter(Boolean).join('\n\n');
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
    ...(cut ? { truncated: true } : {}),
  };
}

/**
 * Read a Google Docs, Sheets or Slides file through its text export, or return null when the page is not one or the export fails.
 * @param {chrome.tabs.Tab} tab
 * @returns {Promise<{ source: string, body: string, truncated: boolean } | null>}
 */
async function readGoogleExport (tab) {
  const target = googleExport(tab.url);
  if (!target) {
    return null;
  }
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fetchTextExport, args: [target.url] }).catch(() => []);
  const text = injection?.result?.text?.trim();

  return text ? { source: `${target.kind} export`, ...capBody(text) } : null;
}

/**
 * Add the article reader to every targeted frame once each is parsed, or as they are when that takes too long.
 * @param {chrome.scripting.InjectionTarget} target
 * @param {boolean} rushed whether the frames already used up the time to load
 * @returns {Promise<void>}
 */
async function addReader (target, rushed) {
  const helper = { target, files: ['readability.js'] };
  const isAdded = !rushed && await within(chrome.scripting.executeScript(helper), INNER_FRAMES_MS);
  if (!isAdded && !await within(chrome.scripting.executeScript({ ...helper, injectImmediately: true }), FROZEN_FRAME_MS)) {
    throw new Error('A frame of the page is frozen.');
  }
}

/**
 * Read every frame's article and extras, falling back to the top frame alone when frames refuse injection.
 * @param {number} tabId
 * @param {boolean} rushed whether the frames already used up the time to load
 * @returns {Promise<Array<{ frameId: number, article: object | null, extras: object | null, expanded: number }>>}
 */
async function readFrames (tabId, rushed) {
  const run = async (allFrames) => {
    const target = { tabId, allFrames };
    const inEach = (func) => chrome.scripting.executeScript({ target, func, injectImmediately: true });
    await addReader(target, rushed);
    const articles = await (rushed ? inEach(readArticle) : chrome.scripting.executeScript({ target, func: readArticle }));
    const expansions = await inEach(expandHiddenComments).catch(() => []);
    const parsed = rushed ? undefined : await within(chrome.scripting.executeScript({ target, func: collectPageExtras }), INNER_FRAMES_MS);
    const extras = parsed ?? await inEach(collectPageExtras);
    const lists = await inEach(collectVirtualLists).catch(() => []);
    const listsByFrame = new Map(lists.map((injection) => [injection.frameId, injection.result ?? []]));
    const extrasByFrame = new Map(extras.map((injection) => [injection.frameId, injection.result && { ...injection.result, lists: listsByFrame.get(injection.frameId) ?? [] }]));
    const expandedByFrame = new Map(expansions.map((injection) => [injection.frameId, injection.result?.clicked ?? 0]));

    return articles
      .map((injection) => ({ frameId: injection.frameId, article: injection.result ?? null, extras: extrasByFrame.get(injection.frameId) ?? null, expanded: expandedByFrame.get(injection.frameId) ?? 0 }))
      .sort((left, right) => left.frameId - right.frameId);
  };
  const read = async (allFrames) => await within(run(allFrames), FRAMES_READ_MS) ?? Promise.reject(new Error('The page is frozen.'));
  try {
    return await read(true);
  } catch {
    return read(false).catch(() => []);
  }
}

/**
 * Return the embedded frame with the most text when it holds clearly more than the page itself.
 * Apps such as Claude artifacts or Notion embeds show their content in a cross-origin iframe the top page cannot see.
 * @param {Array<{ frameId: number, article: object | null }>} frames
 * @param {number} topLength
 * @returns {{ article: object } | null}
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
 * Read the active tab the way a skill or question needs it.
 * @param {'page' | 'page-screenshot' | 'design'} needs
 * @param {AbortSignal} signal
 * @returns {Promise<object>}
 */
async function readMaterial (needs, signal) {
  const tab = await getActiveTab();

  return withSiteAccess(tab.url, async () => {
    if (needs === 'design') {
      return readDesign(tab);
    }
    const material = /^https:\/\/(www\.|m\.)?youtube\.com\/(watch|live\/|shorts\/)/.test(tab.url) ? await readYouTube(tab) : await readPage(tab, signal);
    const screenshot = needs === 'page-screenshot' ? await captureIfAllowed(tab) : null;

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
