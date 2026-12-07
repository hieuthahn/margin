import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { allSitesDir, chromePath, chromium, repoDir } from './paths.mjs';
import { overlaySource } from './harness.mjs';
import { nativeHostProfile } from './native-profile.mjs';
import { buildExtension, prepareAllSites } from './prepare.mjs';

const pagesDir = new URL('./store-pages/', import.meta.url).pathname;
const outDir = `${repoDir}/docs/store`;
const only = process.argv.slice(2);
const answerTimeout = 240_000;

const shots = [
  { name: '1-requirements', page: 'brief', skill: 'Client requirements', heading: /requirement/i },
  { name: '2-summary', page: 'article', skill: 'Summarize', heading: /key points/i },
  { name: '3-design', page: 'site', skill: 'Design system' },
];

/**
 * Serve the synthetic pages the screenshots show.
 *
 * @returns {Promise<import('node:http').Server>}
 */
function servePages () {
  const server = createServer(async (req, res) => {
    try {
      const body = await readFile(`${pagesDir}${req.url.slice(1)}.html`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/**
 * Launch Chrome for Testing at the store's screenshot size with Margin loaded.
 *
 * @param {string} profile - User data directory.
 * @param {object} storage - Values seeded into chrome.storage.local.
 */
async function launch (profile, storage) {
  const context = await chromium.launchPersistentContext(profile, { executablePath: chromePath, headless: true, locale: 'en-US', env: { ...process.env, TZ: 'America/New_York' }, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, args: ['--lang=en-US', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent('serviceworker');
  await sw.evaluate((values) => chrome.storage.local.set(values), storage);

  return { context, sw };
}

/**
 * Open the real in-page sidebar on a page and return its panel frame.
 */
async function openSidebar (context, sw, url) {
  const page = await context.newPage();
  await page.goto(url);
  await sw.evaluate(`(async () => { ${overlaySource}; const [tab] = (await chrome.tabs.query({})).filter((t) => (t.url ?? '') === ${JSON.stringify(url)}); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); })()`);
  let panel;
  for (let i = 0; i < 40 && !panel; i++) {
    await page.waitForTimeout(250);
    panel = page.frames().find((f) => f.url().includes('panel.html'));
  }
  await panel.waitForSelector('.preset');

  return { page, panel };
}

buildExtension();
await prepareAllSites();
const server = await servePages();
const base = `http://127.0.0.1:${server.address().port}`;

for (const shot of shots.filter((s) => !only.length || only.includes(s.name))) {
  const { context, sw } = await launch(await nativeHostProfile(), { providers: [], providerChain: [{ id: 'claude', enabled: true }, { id: 'chatgpt', enabled: false }], browserTools: [], role: 'developer', firstAnswerAt: 1, shortcutUsedAt: 1, barExpanded: false, overlayWidth: 480 });
  const { page, panel } = await openSidebar(context, sw, `${base}/${shot.page}`);
  await panel.click('.preset-open');
  await panel.fill('.preset-tray .preset-search', shot.skill);
  await panel.locator('.preset-tray .preset-run', { hasText: shot.skill }).first().click();
  await panel.waitForSelector('.message.assistant .reply-actions, .message.error', { timeout: answerTimeout });
  const error = await panel.$('.message.error');
  if (error) {
    console.log(shot.name, 'FAILED', await error.textContent());
  } else {
    await panel.evaluate((source) => {
      const pattern = source && new RegExp(source, 'i');
      const headings = [...document.querySelectorAll('.message.assistant h1, .message.assistant h2, .message.assistant h3')];
      const target = (pattern && headings.find((h) => pattern.test(h.textContent))) || document.querySelector('.message.user');
      target?.scrollIntoView({ block: 'start' });
      document.getElementById('jump')?.style.setProperty('visibility', 'hidden');
    }, shot.heading?.source ?? '');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${outDir}/${shot.name}.png` });
    console.log(shot.name, 'saved');
  }
  await context.close();
}

if (!only.length || only.includes('4-setup')) {
  const { context, sw } = await launch('', { browserTools: [], overlayWidth: 480 });
  const { page } = await openSidebar(context, sw, `${base}/brief`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/4-setup.png` });
  console.log('4-setup saved');
  await context.close();
}

server.close();
