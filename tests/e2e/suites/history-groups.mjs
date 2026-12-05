import { setup, ok, reloadPanel } from '../harness.mjs';
import { conv, DAY, HOUR, openHistory, seed, startOfToday } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const today = startOfToday();
const monthLabel = (at) => `Tháng ${new Date(at).getMonth() + 1}, ${new Date(at).getFullYear()}`;
const at45 = today - 45 * DAY + 12 * HOUR;
const at100 = today - 100 * DAY + 12 * HOUR;
await seed(sw, [
  conv({ title: 'Old pinned', pinned: true, at: at100 }),
  conv({ title: 'Today A', url: 'https://www.github.com/a', at: Date.now() }),
  conv({ title: 'Today B', url: 'https://github.com/b', at: Date.now() - 1000 }),
  conv({ title: 'Last night', at: today - HOUR }),
  conv({ title: 'Three days', at: today - 3 * DAY + 12 * HOUR }),
  conv({ title: 'Fifteen days', at: today - 15 * DAY + 12 * HOUR }),
  conv({ title: 'Mid autumn', at: at45 }),
  conv({ title: 'Deep summer', at: at100 + HOUR }),
]);
await openHistory(panel);

const headings = () => panel.$$eval('.history-group', (all) => all.map((heading) => [heading.querySelector('.history-group-name').textContent, heading.querySelector('.history-count').textContent]));
const expected = [['Đã ghim', '1'], ['Hôm nay', '2'], ['Hôm qua', '1'], ['7 ngày qua', '1'], ['30 ngày qua', '1'], [monthLabel(at45), '1'], [monthLabel(at100), '1']];
ok('time view groups pinned, today, yesterday, 7 days, 30 days, then months with counts', JSON.stringify(await headings()) === JSON.stringify(expected), JSON.stringify(await headings()));
ok('a pinned conversation appears only in the pinned group', await panel.$$eval('.history-row .history-title', (all) => all.filter((title) => title.textContent === 'Old pinned').length) === 1);
ok('time view is the default and the switch says so', await panel.$eval('.history-view-switch [data-view="time"]', (button) => button.getAttribute('aria-pressed') === 'true'));

await panel.evaluate(() => {
  const list = document.getElementById('history-list');
  list.style.height = '140px';
  list.style.flex = 'none';
});
await panel.$eval('.history-row[data-id="seed-4"]', (row) => row.scrollIntoView({ block: 'end' }));
const stuck = await panel.evaluate(() => {
  const top = document.getElementById('history-list').getBoundingClientRect().top;
  const pinned = [...document.querySelectorAll('.history-group')].filter((heading) => Math.abs(heading.getBoundingClientRect().top - top) < 1.5);

  return { position: getComputedStyle(document.querySelector('.history-group')).position, names: pinned.map((heading) => heading.textContent) };
});
ok('group headings stick to the top while the list scrolls', stuck.position === 'sticky' && stuck.names.length > 0, JSON.stringify(stuck));
await panel.evaluate(() => {
  const list = document.getElementById('history-list');
  list.style.height = '';
  list.style.flex = '';
});

await panel.click('.history-row[data-id="seed-2"] .history-item');
await panel.waitForSelector('.message.user');
await panel.click('#toggle-history');
await panel.waitForSelector('.history-item.current');
const rectOf = (selector) => panel.$eval(selector, (element) => { const box = element.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, height: box.height }; });
await panel.hover('.history-row[data-id="seed-3"] .history-item');
await panel.waitForTimeout(250);
const current = await rectOf('.history-row[data-id="seed-2"] .history-item');
const hovered = await rectOf('.history-row[data-id="seed-3"] .history-item');
const gap = hovered.top - current.bottom;
ok('the hovered row and the current row keep a visible gap', gap >= 2, `gap=${gap}`);
const paint = await panel.evaluate(() => {
  const read = (id) => { const style = getComputedStyle(document.querySelector(`.history-row[data-id="${id}"] .history-item`)); return { background: style.backgroundColor, shadow: style.boxShadow }; };

  return { current: read('seed-2'), hovered: read('seed-3'), idle: read('seed-4') };
});
ok('hover and current look different from each other and from an idle row', new Set([paint.current.background, paint.hovered.background, paint.idle.background]).size === 3 && paint.current.shadow !== 'none' && paint.hovered.shadow === 'none', JSON.stringify(paint));
ok('the current row is ringed on every side, so the mark holds in right-to-left text', / 0px 0px 0px [1-9][\d.]*px inset$/.test(paint.current.shadow), paint.current.shadow);
const gaps = await panel.$$eval('.history-row', (rows) => rows.slice(1).map((row, index) => row.getBoundingClientRect().top - rows[index].getBoundingClientRect().bottom).filter((value, index) => rows[index].nextElementSibling === rows[index + 1]));
ok('every pair of adjacent rows has a non-zero gap', gaps.length > 0 && gaps.every((value) => value > 0), JSON.stringify(gaps));
await panel.hover('.history-row[data-id="seed-3"] .history-item');
const actions = await panel.$eval('.history-row[data-id="seed-3"] .history-actions', (element) => getComputedStyle(element).opacity);
ok('pin and delete buttons show on hover', actions === '1', actions);
const idleActions = await panel.$eval('.history-row[data-id="seed-4"] .history-actions', (element) => getComputedStyle(element).opacity);
ok('pin and delete buttons stay hidden on an idle row', idleActions === '0', idleActions);
const names = await panel.$eval('.history-row[data-id="seed-3"]', (row) => [...row.querySelectorAll('.history-action')].map((button) => button.getAttribute('aria-label')));
ok('both buttons keep accessible names', names.length === 2 && names.every((name) => name.includes('Today B')), JSON.stringify(names));
await panel.focus('.history-row[data-id="seed-4"] .history-pin');
await panel.waitForTimeout(250);
ok('focus alone reveals the buttons', await panel.$eval('.history-row[data-id="seed-4"] .history-actions', (element) => getComputedStyle(element).opacity) === '1');
const row = await panel.$eval('.history-row[data-id="seed-4"] .history-item', (item) => ({ title: item.querySelector('.history-title').textContent, excerpt: item.querySelector('.history-excerpt').textContent, time: item.querySelector('.history-time').textContent }));
ok('a row shows the title, the last question and a short time', row.title === 'Last night' && row.excerpt === 'Question for Last night' && row.time.length > 0 && row.time.length <= 6, JSON.stringify(row));

await panel.click('.history-view-switch [data-view="site"]');
await panel.waitForSelector('.history-site');
const sites = () => panel.$$eval('.history-group', (all) => all.map((heading) => [heading.querySelector('.history-group-name').textContent, heading.querySelector('.history-count').textContent]));
ok('site view groups by host without www and puts no-page last', JSON.stringify(await sites()) === JSON.stringify([['github.com', '2'], ['Không có trang', '6']]), JSON.stringify(await sites()));
const favicon = await panel.$eval('.history-site .history-fav', (element) => ({ letter: element.textContent, image: element.querySelector('img')?.src ?? '', hasIcon: element.classList.contains('has-icon') }));
ok('the site heading shows the browser favicon or falls back to a letter', favicon.hasIcon ? favicon.image.includes('/_favicon/') && favicon.image.includes('pageUrl=') : favicon.letter === 'G', JSON.stringify(favicon));
ok('a conversation with no page falls back to a neutral mark', (await panel.$$eval('.history-site .history-fav', (all) => all.at(-1).textContent)) === '·');

await panel.click('.history-group[data-key="none"]');
await panel.waitForFunction(() => document.querySelector('.history-group[data-key="none"]')?.getAttribute('aria-expanded') === 'false');
ok('collapsing a site hides its rows and keeps its count', await panel.$$eval('.history-row', (all) => all.length) === 2 && (await sites()).at(-1)[1] === '6');
await panel.click('.history-group[data-key="none"]');
await panel.waitForFunction(() => document.querySelector('.history-group[data-key="none"]')?.getAttribute('aria-expanded') === 'true');
ok('long groups show the first 3 rows and a more button', await panel.$$eval('.history-group[data-key="none"] ~ .history-row', (all) => all.length) === 3 && (await panel.textContent('.history-more')) === 'Xem thêm 3');
await panel.click('.history-more');
await panel.waitForFunction(() => !document.querySelector('.history-more'));
ok('the more button reveals the rest', await panel.$$eval('.history-row', (all) => all.length) === 8);
ok('site rows keep the same gap', (await panel.$$eval('.history-row', (rows) => rows.slice(1).map((r, i) => r.getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom))).every((value) => value > 0));

await seed(sw, [conv({ title: 'Ftp file', url: 'ftp://files.example.org/x' })]);
await panel.click('#history-back');
await openHistory(panel);
const letter = await panel.$$eval('.history-site .history-fav', (all) => all.map((element) => [element.textContent, element.querySelector('img') !== null]));
ok('a non-web address shows its letter and never asks for a favicon', letter[0][0] === 'F' && letter[0][1] === false, JSON.stringify(letter));

await reloadPanel(sw, panel);
await panel.waitForSelector('.preset');
await openHistory(panel);
ok('the chosen view is remembered across a reload', await panel.$eval('.history-view-switch [data-view="site"]', (button) => button.getAttribute('aria-pressed') === 'true') && (await panel.$$('.history-site')).length > 0);
await context.close(); server.close();
