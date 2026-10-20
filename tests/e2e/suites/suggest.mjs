import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'table' });
await panel.waitForSelector('.preset');
ok('a plain page suggests nothing', !(await panel.$('.preset.is-suggested')));

await context.route('https://github.com/acme/app/issues/7', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Login bug · Issue #7</title><h1>Login bug</h1><p>Users cannot sign in.</p>' }));
const issue = await context.newPage();
await issue.goto('https://github.com/acme/app/issues/7');
await issue.bringToFront();
await panel.waitForSelector('.preset.is-suggested', { timeout: 5000 });
const first = await panel.$eval('.preset', (b) => ({ id: b.dataset.preset, suggested: b.classList.contains('is-suggested'), title: b.title }));
ok('a GitHub issue puts the task breakdown first for a developer and marks it', first.id === 'tasks' && first.suggested && first.title.includes('Gợi ý'), JSON.stringify(first));
await sw.evaluate(() => chrome.storage.local.set({ role: 'analyst' }));
await panel.waitForFunction(() => document.querySelector('.preset')?.dataset.preset === 'requirements', null, { timeout: 5000 }).catch(() => {});
ok('an analyst gets the requirements skill first on the same issue', await panel.$eval('.preset', (b) => b.dataset.preset === 'requirements' && b.classList.contains('is-suggested')));
ok('the suggested skill carries a mark besides its color', await panel.$eval('.preset.is-suggested', (b) => getComputedStyle(b, '::before').content.includes('✦')));
const sizes = await panel.$$eval('.preset', (bs) => [...new Set(bs.map((b) => Math.round(b.getBoundingClientRect().height)))]);
ok('suggested skill keeps the preset height', sizes.length === 1, JSON.stringify(sizes));

await page.bringToFront();
await panel.waitForFunction(() => !document.querySelector('.preset.is-suggested'), null, { timeout: 5000 });
ok('back on the plain page the mark goes', true);

await panel.fill('#prompt', 'bảng'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-table', { timeout: 15000 });
const parity = await panel.$$eval('.message.assistant .reply-icon', (bs) => [...new Set(bs.map((b) => `${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`))]);
ok('table copy button matches the other reply icons', parity.length === 1, JSON.stringify(parity));
await panel.evaluate(() => { navigator.clipboard.writeText = async (text) => { globalThis.copied = text; }; });
await panel.click('.message.assistant .reply-table');
const copied = await panel.evaluate(() => globalThis.copied);
ok('table copy writes tab-separated rows', copied === 'ID\tYêu cầu\nF1\tĐăng nhập Google', JSON.stringify(copied));
await sw.evaluate(async () => { const { providers } = await chrome.storage.local.get('providers'); await chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: 'designsuggest' })) }); });
await panel.waitForTimeout(400);
await panel.fill('#prompt', 'design'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .design-md', { timeout: 15000 });
const chips = await panel.$$eval('.message.assistant:last-of-type .suggestion', (cs) => cs.map((c) => c.textContent));
ok('a DESIGN.md reply drops follow-ups asking for a download', chips.length === 1 && chips[0].includes('primary'), JSON.stringify(chips));
await context.close(); server.close();
