import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const rows = ['Alpha one', 'Alpha two', 'Beta one'].map((title, index) => conv({ title, url: `https://${index < 2 ? 'alpha' : 'beta'}.test/page`, at: Date.now() - (index + 1) * 1000 }));
await seed(sw, rows);
await openHistory(panel);
await panel.click('.history-view-switch button[data-view="site"]');
await panel.waitForSelector('.history-site');
const flags = () => panel.$$eval('.history-site', (all) => all.map((heading) => `${heading.dataset.key}:${heading.getAttribute('aria-expanded')}`).join());
const rowTitles = () => panel.$$eval('.history-row .history-title', (all) => all.map((title) => title.textContent).join());
await panel.click('.history-group[data-key="alpha.test"]');
await panel.waitForFunction(() => document.querySelector('.history-group[data-key="alpha.test"]').getAttribute('aria-expanded') === 'false');
ok('a collapsed group hides its rows when nothing is searched', await rowTitles() === 'Beta one', await rowTitles());

await panel.fill('#history-search', 'alpha');
await panel.waitForFunction(() => document.querySelectorAll('.history-row').length === 2);
ok('a search shows the matches of a collapsed group', await rowTitles() === 'Alpha one,Alpha two', await rowTitles());
ok('the heading of a group whose matches are shown says it is expanded', (await flags()) === 'alpha.test:true', await flags());

await panel.click('.history-group[data-key="alpha.test"]', { force: true });
await panel.waitForTimeout(300);
await panel.fill('#history-search', '');
await panel.waitForFunction(() => document.querySelectorAll('.history-site').length === 2);
ok('clicking a heading during a search leaves the remembered collapse unchanged', (await flags()) === 'alpha.test:false,beta.test:true' && await rowTitles() === 'Beta one', `${await flags()} ${await rowTitles()}`);
await context.close(); server.close();
