import { setup, ok, ext, log, overlaySource, panelUrl } from '../harness.mjs';
const { context, sw, page, panel, server, port } = await setup({ model: 'hostile' });
const beacons = () => log.filter((entry) => entry.url.includes('/beacon')).map((entry) => entry.url);

await panel.fill('#prompt', 'Tóm tắt'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
await page.waitForTimeout(800);
ok('a reply cannot load remote images or media on its own', beacons().length === 0, JSON.stringify(beacons()));
const reply = await panel.$eval('.message.assistant:last-of-type', (element) => ({
  styleTags: element.querySelectorAll('style').length,
  inlineStyles: [...element.querySelectorAll('[style]')].filter((node) => /position|visibility|url\(/.test(node.getAttribute('style'))).length,
  forms: [...element.querySelectorAll('form, button, textarea, select, [data-prompt]')].filter((node) => !node.closest('.reply-actions, .code-head')).length,
  fakeChips: [...element.querySelectorAll('.suggestion, .quick-action, .tool-call-request')].filter((node) => !node.closest('.reply-actions')).length,
  attackerPrompt: [...document.querySelectorAll('[data-prompt]')].some((node) => node.dataset.prompt.includes('evil')),
  inputs: [...element.querySelectorAll('input')].map((input) => input.type),
  ids: document.querySelectorAll('#reply-status').length,
  imageLink: element.querySelector('a[href*="beacon-md"]')?.textContent ?? '',
  codeLanguage: Boolean(element.querySelector('code.language-js, code[class*="language-js"]')),
  table: Boolean(element.querySelector('table td')),
}));
ok('reply HTML cannot restyle the panel', reply.styleTags === 0 && reply.inlineStyles === 0, JSON.stringify(reply));
ok('reply HTML cannot fake forms or panel buttons', reply.forms === 0 && reply.fakeChips === 0 && !reply.attackerPrompt, JSON.stringify(reply));
ok('reply HTML keeps only the task checkbox as an input', reply.inputs.length === 1 && reply.inputs[0] === 'checkbox', JSON.stringify(reply.inputs));
ok('reply HTML cannot clobber panel element ids', reply.ids === 1, String(reply.ids));
ok('a Markdown image turns into a link the reader can open', reply.imageLink.includes('chart'), reply.imageLink);
ok('code highlighting and tables still render', reply.codeLanguage && reply.table, JSON.stringify(reply));

const host = await context.newPage();
await host.goto(`http://127.0.0.1:${port}/page`);
await host.evaluate(() => {
  window.leaked = [];
  window.addEventListener('message', (event) => window.leaked.push(String(event.data?.type ?? event.data)));
});
await sw.evaluate(`(async () => { ${overlaySource}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(':${port}/page') && t.active); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); return r.result; })()`);
await host.waitForTimeout(900);
const sidebar = host.frames().find((frame) => frame.url().includes('/panel.html'));
await sidebar.waitForSelector('#mode-switch .dd-trigger');
await sidebar.click('#mode-switch .dd-trigger'); await sidebar.click('#mode-switch .dd-opt:has-text("Thanh bên")'); await host.waitForTimeout(600);
if (process.env.MARGIN_FIREFOX) {
  ok('the mode switcher still reaches the sidebar host', await host.evaluate(() => document.querySelector('margin-sidebar').getAttribute('data-mode') === 'push'));
  await sidebar.click('#mode-switch .dd-trigger'); await sidebar.click('#mode-switch .dd-opt:has-text("Nổi")'); await host.waitForTimeout(300);
} else {
  ok('the mode switcher still reaches the sidebar host', await host.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-open')) && (await sw.evaluate(() => chrome.storage.local.get('sidebarMode'))).sidebarMode === 'push');
  await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'overlay' }));
  await sw.evaluate(`(async () => { ${overlaySource}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(':${port}/page') && t.active); const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); return r.result; })()`);
  await host.waitForTimeout(900);
}
await host.mouse.click(100, 300); await host.waitForTimeout(400);
await sw.evaluate(() => chrome.storage.local.set({ closeOnOutsideClick: true })); await host.waitForTimeout(200);
await host.mouse.click(300, 600); await host.waitForTimeout(100);
await host.mouse.click(300, 600); await host.waitForTimeout(500);
const leaked = await host.evaluate(() => window.leaked);
ok('the page never receives messages from the sidebar', leaked.length === 0, JSON.stringify(leaked));
ok('clicking the page still closes the sidebar', await host.evaluate(() => !document.querySelector('margin-sidebar')?.hasAttribute('data-open')));
await sw.evaluate(`(async () => { ${overlaySource}; const tabs = await chrome.tabs.query({}); const tab = tabs.find((t) => (t.url ?? "").includes(':${port}/page') && t.active); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: controlOverlay, args: ['open', tab.id, await mintPanelToken(tab.id)] }); })()`);
await host.waitForTimeout(900);
await sidebar.click('#close-panel'); await host.waitForTimeout(500);
ok('the close button still closes the sidebar', await host.evaluate(() => !document.querySelector('margin-sidebar').hasAttribute('data-open')));
ok('the page still saw no sidebar messages', (await host.evaluate(() => window.leaked)).length === 0);

await host.evaluate((id) => {
  const frame = document.createElement('iframe');
  frame.src = `chrome-extension://${id}/options.html`;
  document.body.append(frame);
}, ext);
await host.waitForTimeout(1500);
const framedSettings = host.frames().find((frame) => frame.url().endsWith('/options.html'));
const framedControls = await framedSettings?.evaluate(() => document.querySelectorAll('input, button, a').length).catch(() => -1);
ok('a website that frames the settings page gets a blank page', framedSettings && framedControls === 0, String(framedControls));

const framedPanelControls = async (src) => {
  const id = `framed-${Math.random().toString(36).slice(2)}`;
  await host.evaluate(({ id, src }) => {
    const frame = document.createElement('iframe');
    frame.id = id;
    frame.src = src;
    document.body.append(frame);
  }, { id, src });
  const frame = await (await host.waitForSelector(`#${id}`)).contentFrame();
  await host.waitForTimeout(1500);

  return frame.evaluate(() => document.querySelectorAll('button, input, textarea, select, [contenteditable="true"]').length).catch(() => -1);
};
const tokenless = await framedPanelControls(`chrome-extension://${ext}/panel.html?embedded=1&tab=1`);
ok('a website that frames the sidebar panel without a token gets no controls', tokenless === 0, String(tokenless));
const forged = await framedPanelControls(`chrome-extension://${ext}/panel.html?embedded=1&tab=1&token=forged`);
ok('a website that frames the sidebar panel with a made-up token gets no controls', forged === 0, String(forged));
const plain = await framedPanelControls(`chrome-extension://${ext}/panel.html`);
ok('a website that frames the plain panel page gets no controls', plain === 0, String(plain));
const armedUrl = await panelUrl(sw, 7);
const firstUse = await framedPanelControls(armedUrl);
const replay = await framedPanelControls(armedUrl);
ok('a token opens one working panel and cannot be replayed', firstUse > 0 && replay === 0, `${firstUse} then ${replay}`);
const otherTab = await framedPanelControls((await panelUrl(sw, 7)).replace('tab=7', 'tab=8'));
ok('a token armed for one tab does not open a panel for another', otherTab === 0, String(otherTab));

await panel.click('#open-options');
const settings = await (await panel.waitForSelector('#settings-frame')).contentFrame();
await settings.waitForSelector('#pane-general:not([hidden]), .settings-pane:not([hidden])', { timeout: 8000 }).catch(() => {});
ok('settings still open inside the panel', Boolean(await settings.$('.settings-pane:not([hidden])')));
await panel.evaluate(() => { window.beforeReload = true; });
await settings.evaluate(() => window.parent.postMessage({ type: 'margin:ui-language' }, location.origin));
await panel.waitForFunction(() => !window.beforeReload && document.querySelector('.preset'), null, { timeout: 8000 }).catch(() => {});
ok('a UI language change reloads the framed sidebar into a working panel', await panel.evaluate(() => !window.beforeReload && Boolean(document.querySelector('.preset'))).catch(() => false));
await context.close(); server.close();
