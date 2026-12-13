import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const first = conv({ title: 'Alpha', question: 'release   notes', at: Date.now() });
const second = conv({ title: 'Beta', question: 'a different topic', extra: [{ role: 'assistant', text: 'go\ngo' }], at: Date.now() - 100 });
await seed(sw, [first, second]);
await openHistory(panel);
const find = async (query, title) => {
  await panel.fill('#history-search', query);
  await panel.waitForFunction((title) => {
    const titles = [...document.querySelectorAll('.history-title')].map((node) => node.textContent);
    return titles.length === 1 && titles[0] === title;
  }, title, { timeout: 3000 });
  ok(query + ' matches ' + title, true);
};
await find('go go', 'Beta');
ok('a repeated word matches across line breaks in the snippet', await panel.locator('.history-excerpt').textContent() === 'go go');
await panel.fill('#history-search', 'a');
await panel.waitForFunction(() => document.querySelectorAll('.history-row').length === 2);
ok('a replacement search considers the whole list', await panel.locator('.history-row').count() === 2);
await find('RELEASE', 'Alpha');
await find('release     n', 'Alpha');
await panel.waitForFunction(() => document.querySelector('.history-excerpt mark')?.textContent === 'release n', null, { timeout: 2000 });
ok('typing a longer phrase refreshes the highlighted snippet', true);
await seed(sw, [{ ...second, messages: first.messages }]);
await find('release no', 'Beta');
await find('Beta', 'Beta');
await panel.fill('#history-search', '');
await panel.waitForSelector('.history-row');
ok('clearing search keeps the external deletion', await panel.locator('.history-row').count() === 1);
await context.close();
server.close();
