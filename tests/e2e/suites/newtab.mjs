import { emptyPrompt, setup, ok, ext, overlaySource } from '../harness.mjs';
const { context, sw, page, server, port } = await setup();
const origin = `http://127.0.0.1:${port}`;
const tabOf = (needle) => sw.evaluate(async (n) => (await chrome.tabs.query({})).find((t) => (t.url ?? '').includes(n))?.id, needle);
const tabInfo = (id) => sw.evaluate((i) => chrome.tabs.get(i).then((t) => ({ index: t.index, url: t.url, windowId: t.windowId })).catch(() => null), id);
const run = (id, action) => sw.evaluate(`(async () => { ${overlaySource}; const [r] = await chrome.scripting.executeScript({ target: { tabId: ${id} }, func: controlOverlay, args: [${JSON.stringify(action)}, ${id}, await mintPanelToken(${id})] }); return r.result; })()`);
const host = () => page.evaluate(() => [...document.querySelectorAll('margin-sidebar')].map((h) => h.hasAttribute('data-open')));
const sender = await context.newPage();
await sender.goto(`chrome-extension://${ext}/options.html`);
const openInTab = (tabId) => sender.evaluate((id) => chrome.runtime.sendMessage({ type: 'open-in-tab', tabId: id }), tabId);
const errors = [];
const watch = (p) => p.on('pageerror', (e) => errors.push(e.message));

const pageA = await tabOf(`:${port}/page`);
await page.evaluate(() => document.getElementById('crest')?.remove());
await run(pageA, 'open');
await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
const now = Date.now();
await sw.evaluate(({ id, url, now }) => Promise.all([
  chrome.storage.local.set({ conversations: [{ id: 'conv-seed', title: 'Cuộc trò chuyện cũ', url, preset: 'Chat', sessions: {}, createdAt: now, updatedAt: now, messages: [{ role: 'user', text: 'câu hỏi cũ' }, { role: 'assistant', text: 'trả lời cũ **đậm**' }] }] }),
  chrome.storage.session.set({ [`overlayConversation:${id}`]: 'conv-seed', overlayTabs: [id] }),
]), { id: pageA, url: `${origin}/page`, now });

const pageB = await context.newPage();
await pageB.goto(`${origin}/page?b`);
const idB = await tabOf('/page?b');
const sourceA = await tabInfo(pageA);
const beforeB = (await tabInfo(idB)).index;

const [tabA] = await Promise.all([context.waitForEvent('page'), openInTab(pageA)]);
watch(tabA);
await tabA.waitForSelector('.message.assistant');
const tabAId = await tabOf(`panel.html?source=${pageA}`);
const infoA = await tabInfo(tabAId);
ok('open-in-tab opens panel.html?source=<id>', infoA?.url === `chrome-extension://${ext}/panel.html?source=${pageA}`, infoA?.url);
ok('the new tab sits right after the source tab in the same window', infoA?.index === sourceA.index + 1 && infoA?.windowId === sourceA.windowId, JSON.stringify({ infoA, sourceA }));
ok('the tab that was after the source moved one place right', (await tabInfo(idB)).index === beforeB + 1);
await page.waitForFunction(() => !document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
ok('the source tab overlay is closed', JSON.stringify(await host()) === '[false]', JSON.stringify(await host()));
ok('the source tab is no longer marked open', !(await sw.evaluate(() => chrome.storage.session.get('overlayTabs'))).overlayTabs.includes(pageA));

ok('the new tab resumes the same conversation', (await tabA.$$eval('.message', (m) => m.map((e) => e.textContent))).join('|').includes('trả lời cũ'));
ok('the tab panel is the top-level page, not embedded', await tabA.evaluate(() => window.parent === window && document.documentElement.classList.contains('tab-panel') && !document.documentElement.classList.contains('embedded')));
const column = await tabA.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { width: innerWidth, composer: [r('.composer').left, r('.composer').right], thread: [r('.message.user').left] }; });
ok('composer is centered at a readable max width', Math.abs(column.composer[0] - (column.width - column.composer[1])) <= 1 && column.composer[1] - column.composer[0] <= 1000, JSON.stringify(column));
ok('toolbar page chip names the source page', (await tabA.$eval('#page-chip', (c) => c.title)) === `${origin}/page`);

const toggle = (id) => sw.evaluate(async (i) => chrome.action.onClicked.dispatch(await chrome.tabs.get(i)), id);
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations.find((c) => c.id === 'conv-seed').messages.map((m) => m.text));
await tabA.fill('#prompt', 'câu từ tab'); await tabA.press('#prompt', 'Enter');
await tabA.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions'), null, { timeout: 15000 });
const afterTab = await stored();
ok('the turn sent in the tab panel is saved to the shared conversation', afterTab.includes('câu từ tab') && afterTab.length === 4, JSON.stringify(afterTab));
await run(pageA, 'open');
await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
const sideFrame = async () => page.frames().find((f) => f.url().includes('panel.html') && new URL(f.url()).searchParams.get('tab') === String(pageA));
const frameA = await sideFrame();
await frameA.waitForSelector('.message.assistant');
ok('reopening the overlay in the source tab shows the turn sent in the tab panel', (await frameA.$$eval('.message', (m) => m.map((e) => e.textContent))).join('|').includes('câu từ tab'));
const afterOverlay = await stored();
ok('the conversation holds no duplicated turns', new Set(afterOverlay).size === afterOverlay.length && afterOverlay.length === 4, JSON.stringify(afterOverlay));
await frameA.fill('#prompt', 'câu từ overlay'); await frameA.press('#prompt', 'Enter');
await frameA.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions'), null, { timeout: 15000 });
await tabA.waitForFunction(() => document.body.textContent.includes('câu từ overlay'), null, { timeout: 5000 });
const both = await stored();
ok('a turn sent in the overlay reaches the open tab panel without duplicates', both.length === 6 && new Set(both).size === 6, JSON.stringify(both));

await tabA.bringToFront();
await tabA.keyboard.press('Alt+KeyM').catch(() => {});
await page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'));
await tabA.waitForEvent('close', { timeout: 5000 }).catch(() => {});
ok('Alt+M on the tab panel closes it', !(await tabOf(`panel.html?source=${pageA}`)));
ok('Alt+M on the tab panel activates the source tab with its overlay open', (await sw.evaluate((i) => chrome.tabs.get(i).then((t) => t.active), pageA)) && JSON.stringify(await host()) === '[true]');

const [tabB] = await Promise.all([context.waitForEvent('page'), openInTab(idB)]);
watch(tabB);
await tabB.waitForSelector('#context-chips [data-id="active-page"]');
const chip = await tabB.$eval('#context-chips [data-id="active-page"] .context-open', (c) => ({ name: c.querySelector('.context-name').textContent, title: c.title }));
ok('page chip shows the source page, not the panel tab', chip.name === 'Trang thử' && chip.title === `${origin}/page?b`, JSON.stringify(chip));
await tabB.click('#prompt');
await tabB.keyboard.type('@');
await tabB.waitForSelector('.slash-menu:not([hidden]) [role="option"], .slash-menu:not([hidden]) .menu-item', { timeout: 5000 }).catch(() => {});
const mention = await tabB.$$eval('.slash-menu *', (n) => n.map((e) => e.textContent).join(' '));
ok('the @ list offers the page tabs and leaves out the panel tab', mention.includes('Trang thử') && !mention.includes('Margin'), mention.slice(0, 200));
await tabB.keyboard.press('Escape');
await emptyPrompt(tabB);

await pageB.close();
await tabB.waitForFunction(() => !document.querySelector('#context-chips [data-id="active-page"]'), null, { timeout: 5000 });
ok('closing the source tab drops the page chip', !(await tabB.$('#context-chips [data-id="active-page"]')));
await tabB.fill('#prompt', 'còn chạy không'); await tabB.press('#prompt', 'Enter');
await tabB.waitForFunction(() => document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
ok('the tab panel still answers after its source closed', Boolean(await tabB.$('.message.assistant .reply-actions')));
await tabB.reload();
await tabB.waitForSelector('.preset, .message');
ok('reloading with a closed source works', Boolean(await tabB.$('#prompt')));
const orphanId = await tabOf(`panel.html?source=${idB}`);
await toggle(orphanId);
await tabB.waitForTimeout(500);
ok('toggle on a tab panel whose source is gone leaves it open', Boolean(await tabInfo(orphanId)));
ok('no uncaught error in the tab panels', errors.length === 0, errors.join(' | '));

for (const scheme of ['light', 'dark']) {
  await tabB.setViewportSize({ width: 1440, height: 900 });
  await tabB.emulateMedia({ colorScheme: scheme });
  await tabB.bringToFront();
  await tabB.screenshot({ path: `newtab-${scheme}.png` });
}
await context.close(); server.close();
