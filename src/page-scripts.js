import { collectDesignSignals, readArticle, readYouTubeFromPlayer, readYouTubeFromTranscriptPanel } from './extractors.js';
import { controlOverlay } from './overlay.js';
import { readYouTubeComments } from './youtube-comments.js';
import { collectPageExtras, fetchPageResource } from './page-extras.js';
import { expandHiddenComments, expandTruncatedText } from './page-expand.js';

/**
 * Answer from the page; injected without injectImmediately, it answers once the document is parsed.
 * @returns {boolean}
 */
export function isLoaded () {
  return true;
}

/**
 * Measure this frame's view: its area, whether it still loads, and the area from which a frame in it may hold the main content.
 * That is half the view once a frame the user can see and use fills it, 0 in a frameset, which has no text of its own, else null.
 * @returns {{ area: number, loading: boolean, mainFrameArea: number | null }}
 */
export function measureView () {
  const area = innerWidth * innerHeight;
  const span = (start, end, limit) => Math.max(0, Math.min(end, limit) - Math.max(start, 0));
  const isMain = (frame) => {
    const { left, right, top, bottom } = frame.getBoundingClientRect();

    return span(left, right, innerWidth) * span(top, bottom, innerHeight) * 2 >= area
      && frame.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && getComputedStyle(frame).pointerEvents !== 'none';
  };
  const awaitsAnswer = () => {
    try {
      return location.href === 'about:blank' && self.frameElement.loading !== 'lazy' && /^https?:/.test(self.frameElement.src);
    } catch {
      return false;
    }
  };
  const awaitsScripts = document.readyState === 'interactive' && performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd === 0;

  const hasMainFrame = [...document.querySelectorAll('iframe')].some(isMain);

  return {
    area,
    loading: document.readyState === 'loading' || awaitsScripts || awaitsAnswer(),
    mainFrameArea: document.body?.tagName === 'FRAMESET' ? 0 : hasMainFrame ? area / 2 : null,
  };
}

/**
 * List the tools the page registered with WebMCP, read in the page's own world.
 * @returns {Promise<Array<{ name: string, description: string, inputSchema: object | string }>>}
 */
export async function readPageTools () {
  if (typeof document.modelContext?.getTools !== 'function') {
    return [];
  }
  const tools = await document.modelContext.getTools();

  return tools.map((tool) => ({ name: String(tool.name), description: String(tool.description ?? ''), inputSchema: tool.inputSchema ?? null }));
}

/**
 * Run one WebMCP tool in the page's own world and return its result or the error it raised.
 * @param {string} name
 * @param {Record<string, unknown>} input
 * @returns {Promise<{ result?: unknown, error?: string }>}
 */
export async function runPageTool (name, input) {
  const tool = (await document.modelContext?.getTools?.() ?? []).find((entry) => entry.name === name);
  if (!tool) {
    return { error: `The page no longer offers ${name}.` };
  }
  try {
    return { result: JSON.parse(JSON.stringify(await document.modelContext.executeTool(tool, input)) ?? 'null') };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}

/**
 * Jump the page's video to a moment and play it, through the YouTube player when the page has one.
 * @param {number} targetSeconds
 */
export function seekPlayer (targetSeconds) {
  const player = document.querySelector('#movie_player');
  if (typeof player?.seekTo === 'function') {
    player.seekTo(targetSeconds, true);
    player.playVideo?.();

    return;
  }
  const video = document.querySelector('video');
  if (video) {
    video.currentTime = targetSeconds;
    video.play();
  }
}

/**
 * Name every function Margin injects into a tab, so a frame without the scripting API can ask for one by name.
 */
export const PAGE_SCRIPTS = Object.freeze({
  collectDesignSignals,
  collectPageExtras,
  controlOverlay,
  expandHiddenComments,
  expandTruncatedText,
  fetchPageResource,
  isLoaded,
  measureView,
  readArticle,
  readPageTools,
  readYouTubeComments,
  readYouTubeFromPlayer,
  readYouTubeFromTranscriptPanel,
  runPageTool,
  seekPlayer,
});

export const PAGE_SCRIPT_FILES = Object.freeze(['readability.js']);
