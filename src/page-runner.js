import { t } from './i18n.js';

const TOP_LOAD_MS = 5000;
const FRAMES_LOAD_MS = 2000;
const SETTLE_MS = 300;
const WORK_CHECK_MS = 10000;
const FROZEN_MS = 5000;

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
 * Run scripts in a tab so that only waiting for a frame to load is limited, and work goes on for as long as the page responds.
 * Every call rejects once the user stopped, and rejects with `frozen` set when a frame no longer runs scripts.
 * @param {number} tabId
 * @param {AbortSignal} [signal]
 * @returns {{
 *   run: (injection: object) => Promise<Array<chrome.scripting.InjectionResult>>,
 *   runLoaded: (injection: object) => Promise<Array<chrome.scripting.InjectionResult> | undefined>,
 *   wasCut: () => boolean,
 * }}
 */
export function createPageRunner (tabId, signal) {
  let budget = TOP_LOAD_MS;
  let cut = false;
  let hasFrozenFrame = false;
  const execute = async ({ allFrames = false, ...injection }, injectImmediately) => {
    signal?.throwIfAborted();
    if (allFrames && hasFrozenFrame) {
      throw Object.assign(new Error(t('error.pageFrozen')), { frozen: true });
    }

    return chrome.scripting.executeScript({ ...injection, target: { tabId, allFrames }, injectImmediately });
  };
  const assertResponds = async ({ allFrames }) => {
    if (!await within(execute({ allFrames, files: ['readability.js'] }, true), FROZEN_MS)) {
      cut = true;
      hasFrozenFrame = true;
      throw Object.assign(new Error(t('error.pageFrozen')), { frozen: true });
    }
  };

  /**
   * Run a script at once, in whatever state the frames are, without a limit while they respond.
   * @param {{ func?: Function, files?: Array<string>, args?: Array<unknown>, allFrames?: boolean }} injection
   * @returns {Promise<Array<chrome.scripting.InjectionResult>>}
   */
  const run = async (injection) => {
    if (hasFrozenFrame) {
      await assertResponds(injection);
    }
    const work = execute(injection, true);
    let results = await within(work, WORK_CHECK_MS);
    while (!results) {
      await assertResponds(injection);
      results = await within(work, WORK_CHECK_MS);
    }

    return results;
  };

  /**
   * Run a script once the frames are parsed, sharing one loading time between all calls.
   * @param {{ func?: Function, files?: Array<string>, allFrames?: boolean }} injection
   * @returns {Promise<Array<chrome.scripting.InjectionResult> | undefined>} undefined once a frame was still loading after that time
   */
  const runLoaded = async (injection) => {
    if (cut) {
      return undefined;
    }
    budget = injection.allFrames ? Math.min(budget, FRAMES_LOAD_MS) : budget;
    const startedAt = Date.now();
    const work = execute(injection, false);
    let results = await within(work, budget);
    budget = Math.max(0, budget - (Date.now() - startedAt));
    if (!results) {
      await assertResponds(injection);
      results = await within(work, SETTLE_MS);
    }
    cut = !results;

    return results;
  };

  return { run, runLoaded, wasCut: () => cut };
}
