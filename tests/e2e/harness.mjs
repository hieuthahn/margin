import { readFile } from 'node:fs/promises';
import { chromium, chromePath, allSitesDir, srcDir } from './paths.mjs';
import { startMock, log } from './mock.mjs';
export { log };
export const ext = 'ddagmfenmpnjdoaaanejonjeafdoflka';
export const ok = (l, c, x = '') => console.log(c ? 'PASS' : 'FAIL', l, x);
const tokenSource = (await readFile(`${srcDir}/panel-token.js`, 'utf8')).replaceAll('export ', '');
export const overlaySource = `${(await readFile(`${srcDir}/overlay.js`, 'utf8')).replaceAll('export ', '')}\n${tokenSource}`;
export const panelUrl = async (sw, tab = 1) => `chrome-extension://${ext}/panel.html?embedded=1&tab=${tab}&token=${await sw.evaluate(`(async () => { ${tokenSource}; return mintPanelToken(${tab}); })()`)}`;
export async function reloadPanel (sw, frame) {
  const { searchParams } = new URL(frame.url());
  await sw.evaluate(`(async () => { ${tokenSource}; await mintPanelToken(${Number(searchParams.get('tab'))}, ${JSON.stringify(searchParams.get('token'))}); })()`);
  await frame.evaluate(() => { window.beforeReload = true; location.reload(); });
  await frame.waitForFunction(() => !window.beforeReload && document.getElementById('more-chip')?.title, null, { timeout: 15000 });
}
export async function setup ({ model = 'm-a', userDataDir = '', storage = { barExpanded: true }, extPath = allSitesDir } = {}) {
  const server = await startMock(); const port = server.address().port;
  const context = await chromium.launchPersistentContext(userDataDir, { executablePath: chromePath, headless: true, locale: 'vi-VN', viewport: { width: 900, height: 900 }, args: ['--lang=vi-VN', `--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`] });
  let [sw] = context.serviceWorkers(); sw ??= await context.waitForEvent('serviceworker');
  await sw.evaluate(({ base, model, storage }) => chrome.storage.local.set({ providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: model, models: ['m-a', 'slow', 'think'] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' }, browserTools: [], ...storage }), { base: `http://127.0.0.1:${port}/v1`, model, storage });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}/page`);
  await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
  const panel = await (await page.waitForSelector('#crest')).contentFrame();
  await panel.waitForSelector('.preset');
  const chats = () => log.filter((e) => e.url.endsWith('/chat/completions'));
  const lastUser = () => JSON.stringify(chats().at(-1)?.json.messages.at(-1)?.content ?? '');

  return { context, sw, page, panel, server, port, chats, lastUser };
}
/**
 * Wait out the caret reset after an editor gets the focus, which would undo the selection fill() replaces.
 * tiptap focuses one frame later, and ProseMirror restores its caret 20 ms after that.
 * @param {import('playwright-core').Frame | import('playwright-core').Page} panel
 * @returns {Promise<void>}
 */
export const caretSettled = (panel) => panel.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20))));
/**
 * Wait until the mock server received a number of chat requests; the reply bubble and the busy state show before a request goes out.
 * @param {() => Array<object>} chats
 * @param {number} count
 * @returns {Promise<void>}
 */
export async function requestsArrived (chats, count) {
  const end = Date.now() + 10000;
  while (chats().length < count && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
/**
 * Empty the prompt with the keyboard: `fill('')` presses Delete before the editor has read the new selection, so the text can stay.
 * @param {import('playwright-core').Page | import('playwright-core').Frame} panel
 * @returns {Promise<void>}
 */
export async function emptyPrompt (panel) {
  await panel.press('#prompt', 'ControlOrMeta+A');
  await panel.press('#prompt', 'Delete');
  const left = await panel.textContent('#prompt');
  if (left) {
    throw new Error(`the prompt still holds ${JSON.stringify(left)}`);
  }
}
export async function showAllSkills (panel) {
  if (await panel.getAttribute('.preset-open', 'aria-expanded') !== 'true') {
    await panel.click('.preset-open');
  }
  await panel.waitForSelector('.preset-tray:not(.is-leaving) .preset-run');
  if (await panel.$('.preset-tray:not(.is-leaving) .preset-more')) {
    await panel.click('.preset-tray:not(.is-leaving) .preset-more');
  }
}
export async function runSkill (panel, id) {
  await showAllSkills(panel);
  await panel.click(`.preset-tray:not(.is-leaving) .preset-run[data-preset="${id}"]`);
}
export async function showPane (page, key) {
  await page.evaluate((k) => { location.hash = k; }, key);
  await page.waitForSelector(`#pane-${key}:not([hidden])`);
}
