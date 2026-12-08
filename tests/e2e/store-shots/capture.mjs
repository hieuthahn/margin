import { allSitesDir, chromePath, chromium } from '../paths.mjs';
import { overlaySource } from '../harness.mjs';
import { nativeHostProfile } from '../native-profile.mjs';

export const slot = { width: 1152, height: 632 };
const answerTimeout = 300_000;
const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const locales = { en: { tag: 'en-US', ui: 'en', answer: 'English' }, vi: { tag: 'vi-VN', ui: 'vi', answer: 'Tiếng Việt' } };

/**
 * Launch a visible Chrome for Testing with Margin, answering through Claude Code, since some sites refuse headless browsers.
 * @param {'en' | 'vi'} lang
 */
async function launch (lang) {
  const locale = locales[lang];
  const context = await chromium.launchPersistentContext(await nativeHostProfile(), { executablePath: chromePath, headless: false, locale: locale.tag, userAgent, viewport: slot, deviceScaleFactor: 1, args: [`--lang=${locale.tag}`, '--disable-blink-features=AutomationControlled', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent('serviceworker');
  await sw.evaluate((values) => chrome.storage.local.set(values), { providers: [], providerChain: [{ id: 'claude', enabled: true }, { id: 'chatgpt', enabled: false }], browserTools: [], role: 'developer', firstAnswerAt: 1, shortcutUsedAt: 1, barExpanded: false, overlayWidth: 440, uiLanguage: locale.ui, language: locale.answer });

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
 * Ask Margin about a real page and save the browser view at the frame's screenshot size.
 * @param {import('./shots.mjs').Shot} shot
 * @param {'en' | 'vi'} lang
 * @param {string} path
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
    await panel.press('#prompt', 'Enter');
    await panel.waitForSelector('.message.assistant .reply-actions, .message.error', { timeout: answerTimeout });
    const error = await panel.$('.message.error');
    if (error) {
      console.log(shot.name, lang, 'FAILED', await error.textContent());

      return false;
    }
    await panel.evaluate(() => {
      document.querySelector('.message.user')?.scrollIntoView({ block: 'start' });
      document.getElementById('jump')?.style.setProperty('visibility', 'hidden');
    });
    await site.tidy?.(page);
    await page.mouse.move(0, slot.height - 1);
    await page.waitForTimeout(600);
    await page.screenshot({ path });

    return true;
  } finally {
    await context.close();
  }
}
