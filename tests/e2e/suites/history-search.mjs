import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, page, panel, server } = await setup();
const long = 'Phần mở đầu rất dài để đoạn trích phải cắt bớt phía trước, rồi đến điều khoản thanh toán trong hợp đồng 30 ngày kể từ ngày nghiệm thu, và phần kết cũng dài để bị cắt phía sau luôn.';
await seed(sw, [
  conv({ title: 'Soạn hợp đồng freelance', question: 'Thanh toán 30 ngày' }),
  conv({ title: 'Thread Reddit về MV3', url: 'https://www.reddit.com/r/x', question: 'Tóm tắt giúp', extra: [{ role: 'assistant', text: long }] }),
  conv({ title: 'Ghi chú hợp đồng thuê nhà', question: 'Điều 5 nói gì' }),
  conv({ title: 'Checklist ra mắt', url: 'https://example.com/hop-dong', question: 'Mục nào còn thiếu' }),
]);
await openHistory(panel);
await panel.fill('#history-search', 'hợp đồng');
await panel.waitForFunction(() => document.querySelectorAll('.history-row').length === 3);
const rows = await panel.$$eval('.history-row', (all) => all.map((row) => ({
  title: row.querySelector('.history-title').textContent,
  titleMarks: [...row.querySelectorAll('.history-title mark')].map((mark) => mark.textContent),
  excerpt: row.querySelector('.history-excerpt').textContent,
  excerptMarks: [...row.querySelectorAll('.history-excerpt mark')].map((mark) => mark.textContent),
})));
const byTitle = (title) => rows.find((row) => row.title === title);
ok('search keeps the conversations that match in the title or in a message', rows.map((row) => row.title).sort().join('|') === ['Ghi chú hợp đồng thuê nhà', 'Soạn hợp đồng freelance', 'Thread Reddit về MV3'].sort().join('|'), JSON.stringify(rows.map((row) => row.title)));
ok('matches in the title are highlighted and the title text is unchanged', byTitle('Soạn hợp đồng freelance')?.titleMarks.join() === 'hợp đồng' && byTitle('Ghi chú hợp đồng thuê nhà')?.titleMarks.join() === 'hợp đồng');
ok('a title that matches without a message hit still shows the last question', byTitle('Soạn hợp đồng freelance')?.excerpt === 'Thanh toán 30 ngày' && byTitle('Soạn hợp đồng freelance').excerptMarks.length === 0);

await panel.fill('#history-search', 'ĐIỀU KHOẢN');
await panel.waitForFunction(() => document.querySelectorAll('.history-row').length === 1);
const snippet = await panel.$eval('.history-row', (row) => ({ title: row.querySelector('.history-title').textContent, excerpt: row.querySelector('.history-excerpt').textContent, marks: [...row.querySelectorAll('mark')].map((mark) => mark.textContent) }));
ok('a match only inside a message shows the snippet around it, case-insensitively', snippet.title === 'Thread Reddit về MV3' && snippet.marks.join() === 'điều khoản' && snippet.excerpt.startsWith('…') && snippet.excerpt.endsWith('…') && snippet.excerpt.includes('thanh toán trong hợp đồng') && snippet.excerpt.length < long.length, JSON.stringify(snippet));

await panel.fill('#history-search', 'hop-dong');
await panel.waitForFunction(() => document.querySelectorAll('.history-row').length === 1);
ok('the address is still searched', await panel.textContent('.history-title') === 'Checklist ra mắt');

await panel.fill('#history-search', 'a(b[');
await panel.waitForSelector('.history-empty');
ok('regex characters in a search are literal and an empty result says so', await panel.textContent('.history-empty') === 'Không tìm thấy cuộc trò chuyện nào.');

await panel.fill('#history-search', '');
await panel.waitForFunction(() => document.querySelectorAll('.history-row').length === 4);
await panel.evaluate(() => document.activeElement.blur());
await page.keyboard.press('/');
ok('/ focuses the search box when focus is not in a text field', await panel.evaluate(() => document.activeElement?.id === 'history-search' && document.getElementById('history-search').value === ''));
await page.keyboard.press('/');
ok('/ types normally while the search box has focus', await panel.inputValue('#history-search') === '/');
await panel.fill('#history-search', '');
await panel.focus('.history-row .history-item');
await page.keyboard.press('/');
ok('/ works from a row too', await panel.evaluate(() => document.activeElement?.id === 'history-search'));

await panel.click('#history-back');
await panel.evaluate(() => document.activeElement.blur());
await page.keyboard.press('/');
ok('/ does nothing outside the history view', await panel.evaluate(() => document.activeElement?.id !== 'history-search' && document.getElementById('history-search').value === ''));

await seed(sw, []);
await openHistory(panel);
ok('an empty history shows the empty state', await panel.textContent('.history-empty') === 'Chưa có lịch sử chat.');
await context.close(); server.close();
