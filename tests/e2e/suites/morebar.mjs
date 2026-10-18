import { setup, ok, ext } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ storage: {} });
const shown = (selector) => panel.$eval(selector, (element) => getComputedStyle(element).display !== 'none' && element.getBoundingClientRect().width > 0);
await panel.waitForFunction(() => document.getElementById('more-chip').title);

ok('new user starts compact', await panel.$eval('#composer', (element) => element.classList.contains('is-compact')));
ok('tools chip hidden', !await shown('#tools-chip'));
ok('more chip visible', await shown('#more-chip'));
ok('first answer stored', (await sw.evaluate(() => chrome.storage.local.get('barExpanded'))).barExpanded === false);

const box = (selector) => panel.$eval(selector, (element) => { const rect = element.getBoundingClientRect(); return { height: rect.height, className: element.className }; });
await panel.click('#more-chip');
await panel.waitForFunction(() => !document.getElementById('composer').classList.contains('is-compact'));
ok('click expands', await shown('#tools-chip'));
ok('aria-expanded true', await panel.$eval('#more-chip', (element) => element.getAttribute('aria-expanded')) === 'true');
const more = await box('#more-chip');
const tools = await box('#tools-chip');
ok('parity class with tools chip', more.className.split(' ')[0] === 'bar-chip' && tools.className.split(' ')[0] === 'bar-chip', `${more.className} vs ${tools.className}`);
ok('parity height with tools chip', more.height === tools.height, `${more.height} vs ${tools.height}`);
ok('label says fewer', /Ẩn bớt/.test(await panel.$eval('#more-chip', (element) => element.getAttribute('aria-label'))));

const reopened = await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest2'; document.body.append(f); }, `chrome-extension://${ext}/panel.html?embedded=1&tab=1`);
const second = await (await page.waitForSelector('#crest2')).contentFrame();
await second.waitForFunction(() => document.getElementById('more-chip').title);
ok('expanded state persists', !await second.$eval('#composer', (element) => element.classList.contains('is-compact')));

await panel.click('#more-chip');
await panel.waitForFunction(() => document.getElementById('composer').classList.contains('is-compact'));
ok('click collapses', !await shown('#tools-chip'));
await sw.evaluate(() => chrome.storage.local.set({ modelOverride: { provider: 'ds', model: 'm-a' } }));
await panel.waitForTimeout(300);
ok('effort hidden while compact', !await shown('#effort-slot'));

await sw.evaluate(() => chrome.storage.local.remove('barExpanded'));
await sw.evaluate(() => chrome.storage.local.set({ browserTools: [{ id: 't', name: 'x', label: 'X', enabled: true }] }));
await panel.waitForFunction(() => !document.getElementById('composer').classList.contains('is-compact'));
ok('existing tool user starts expanded', (await sw.evaluate(() => chrome.storage.local.get('barExpanded'))).barExpanded === true);

await context.close(); server.close();
