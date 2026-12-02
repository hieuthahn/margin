import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
await seed(sw, [
  conv({ title: 'Double spaced text', question: 'Anything', extra: [{ role: 'assistant', text: 'Please pay within  30 days after delivery.' }] }),
  conv({ title: 'Single spaced text', question: 'Anything', extra: [{ role: 'assistant', text: 'Please pay within 30 days after delivery.' }] }),
  conv({ title: 'Two matches', question: 'Anything', extra: [{ role: 'assistant', text: 'Older reply: pay within 30 days.' }, { role: 'assistant', text: 'Newer reply: pay within 30 days.' }] }),
  conv({ title: 'Unrelated', question: 'Nothing here' }),
]);
await openHistory(panel);
await panel.fill('#history-search', 'within  30');
await panel.waitForFunction(() => document.querySelectorAll('.history-row').length === 3);
await panel.waitForTimeout(300);
const rows = await panel.$$eval('.history-row', (all) => all.map((row) => ({ title: row.querySelector('.history-title').textContent, excerpt: row.querySelector('.history-excerpt').textContent, marks: [...row.querySelectorAll('.history-excerpt mark')].map((mark) => mark.textContent.replace(/\s+/g, ' ')) })));
const byTitle = (title) => rows.find((row) => row.title === title);
ok('a query typed with two spaces matches text that has one space', byTitle('Single spaced text') !== undefined, JSON.stringify(rows));
ok('a query typed with two spaces highlights the match in the snippet of a double-spaced text', byTitle('Double spaced text')?.marks.join() === 'within 30', JSON.stringify(rows));
ok('a query typed with two spaces highlights the match in the snippet of a single-spaced text', byTitle('Single spaced text')?.marks.join() === 'within 30', JSON.stringify(rows));
ok('a chat with two matching messages shows the snippet of the newest one', byTitle('Two matches')?.excerpt.includes('Newer reply') && !byTitle('Two matches').excerpt.includes('Older reply'), JSON.stringify(byTitle('Two matches')));
ok('a chat without the words stays out of the results', byTitle('Unrelated') === undefined, JSON.stringify(rows));
await context.close(); server.close();
