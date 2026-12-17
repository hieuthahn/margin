import { mkdir, rm, writeFile } from 'node:fs/promises';
import { allSitesDir, chromePath, chromium } from '../paths.mjs';
import { overlaySource } from '../harness.mjs';
import { nativeHostProfile } from '../native-profile.mjs';
import { encodeClip } from './clip.mjs';

export const slot = { width: 960, height: 612 };
export const pixelRatio = 3;
const answerTimeout = 300_000;
const thinkingKept = 0.8;
const revealStretch = 2.5;
const maxReveal = 3;
const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const locales = { en: { tag: 'en-US', ui: 'en', answer: 'English' }, vi: { tag: 'vi-VN', ui: 'vi', answer: 'Tiếng Việt' } };

/**
 * Launch a visible Chrome for Testing with Margin, answering through Claude Code, since some sites refuse headless browsers.
 * @param {'en' | 'vi'} lang
 */
async function launch (lang) {
  const locale = locales[lang];
  const context = await chromium.launchPersistentContext(await nativeHostProfile(), { executablePath: chromePath, headless: false, locale: locale.tag, userAgent, viewport: slot, deviceScaleFactor: pixelRatio, args: [`--lang=${locale.tag}`, '--disable-blink-features=AutomationControlled', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent('serviceworker');
  await sw.evaluate((values) => chrome.storage.local.set(values), { providers: [], providerChain: [{ id: 'claude', enabled: true }, { id: 'chatgpt', enabled: false }], browserTools: [], role: 'developer', firstAnswerAt: 1, shortcutUsedAt: Date.now(), barExpanded: false, overlayWidth: 440, uiLanguage: locale.ui, language: locale.answer });

  return { context, sw };
}

/**
 * Open the in-page sidebar on the page already showing and return its panel frame.
 */
async function openSidebar (page, sw) {
  const url = page.url();
  await sw.evaluate(`(async () => { ${overlaySource}; const [tab] = (await chrome.tabs.query({})).filter((t) => (t.url ?? '') === ${JSON.stringify(url)}); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); })()`);
  let panel;
  for (let i = 0; i < 40 && !panel; i++) {
    await page.waitForTimeout(250);
    panel = page.frames().find((f) => f.url().includes('panel.html'));
  }
  await panel.waitForSelector('.preset');

  return panel;
}

/**
 * Record the page as Chrome paints it, in device pixels, until stopped.
 * @param {import('playwright-core').Page} page
 */
async function startRecording (page) {
  const session = await page.context().newCDPSession(page);
  const frames = [];
  session.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ data, time: metadata.timestamp });
    session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await session.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: slot.width * pixelRatio, maxHeight: slot.height * pixelRatio });

  return async () => {
    await session.send('Page.stopScreencast');
    await session.detach();

    return frames;
  };
}

/**
 * Scroll the thread back to the question the way a reader drags it, over `seconds`.
 * @param {import('playwright-core').Frame} panel
 * @param {number} seconds
 */
function scrollToQuestion (panel, seconds) {
  return panel.evaluate((duration) => new Promise((resolve) => {
    const thread = document.getElementById('thread');
    const question = document.querySelector('.message.user');
    const from = thread.scrollTop;
    const to = Math.max(0, question.offsetTop - thread.offsetTop - 8);
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
      thread.scrollTop = from + (to - from) * eased;
      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(step);
  }), seconds * 1000);
}

/**
 * Measure where the panel sits and where each note's target line is, in CSS pixels of the page view.
 * @param {import('playwright-core').Page} page
 * @param {import('playwright-core').Frame} panel
 * @param {Array<{ at: string }>} notes
 */
async function measure (page, panel, notes) {
  const frameBox = await (await panel.frameElement()).boundingBox();
  const inPanel = await panel.evaluate((selectors) => {
    const reply = [...document.querySelectorAll('.message.assistant')].at(-1);
    const thread = document.getElementById('thread').getBoundingClientRect();
    const lineOf = (selector) => {
      const target = reply.querySelector(selector);
      if (!target) {
        return null;
      }
      const box = target.getBoundingClientRect();

      return box.top + Math.min(box.height, 22) / 2;
    };

    return { thread: { top: thread.top, bottom: thread.bottom }, anchors: selectors.map(lineOf) };
  }, notes.map((note) => note.at));

  return {
    panel: { left: frameBox.x, top: frameBox.y, width: frameBox.width, height: frameBox.height },
    thread: { top: frameBox.y + inPanel.thread.top, bottom: frameBox.y + inPanel.thread.bottom },
    anchors: inPanel.anchors.map((y) => (y === null ? null : frameBox.y + y)),
  };
}

/**
 * Ask Margin about a real page, record the answer streaming and the scroll back to it, and save the final view.
 * @param {import('./shots.mjs').Shot} shot
 * @param {'en' | 'vi'} lang
 * @param {string} path - Where the still goes; the clip and its measurements go beside it.
 * @returns {Promise<boolean>} whether the answer arrived and the view was saved
 */
export async function capture (shot, lang, path) {
  const { context, sw } = await launch(lang);
  try {
    const page = context.pages()[0] ?? await context.newPage();
    const site = shot[lang];
    if (site.warmUp) {
      await page.goto(site.warmUp, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(2500);
    }
    await page.goto(site.url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    await site.tidy?.(page);
    const panel = await openSidebar(page, sw);
    await panel.fill('#prompt', (site.skill ?? shot.skill) ? `/${site.skill ?? shot.skill}` : site.ask);
    await panel.press('#prompt', 'Escape');
    await page.mouse.move(0, slot.height - 1);
    await panel.evaluate(() => document.getElementById('jump')?.style.setProperty('visibility', 'hidden'));
    const stopRecording = await startRecording(page);
    const marks = { send: Date.now() / 1000 };
    await page.waitForTimeout(600);
    await panel.press('#prompt', 'Enter');
    await panel.waitForFunction(() => [...([...document.querySelectorAll('.message.assistant')].at(-1)?.children ?? [])].some((child) => child.tagName === 'DIV' && !child.className && child.textContent.trim()), null, { timeout: answerTimeout, polling: 100 });
    marks.first = Date.now() / 1000;
    await panel.waitForSelector('.message.assistant .reply-actions, .message.error', { timeout: answerTimeout });
    marks.done = Date.now() / 1000;
    const error = await panel.$('.message.error');
    if (error) {
      await stopRecording();
      console.log(shot.name, lang, 'FAILED', await error.textContent());

      return false;
    }
    await page.waitForTimeout(700);
    marks.scroll = Date.now() / 1000;
    await scrollToQuestion(panel, 1.8);
    await page.waitForTimeout(1200);
    marks.end = Date.now() / 1000;
    const frames = await stopRecording();
    await page.screenshot({ path });
    const meta = { slot, pixelRatio, ...await measure(page, panel, site.notes ?? []) };
    const clipDir = path.replace(/\.png$/, '-frames');
    await rm(clipDir, { recursive: true, force: true });
    await mkdir(clipDir, { recursive: true });
    meta.clip = await encodeClip(frames, marks, { dir: clipDir, out: path.replace(/\.png$/, '.mp4'), thinkingKept, revealStretch, maxReveal });
    await rm(clipDir, { recursive: true, force: true });
    await writeFile(path.replace(/\.png$/, '.json'), `${JSON.stringify(meta, null, 2)}\n`);

    return true;
  } finally {
    await context.close();
  }
}
