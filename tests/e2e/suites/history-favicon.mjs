import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const now = Date.now();
await panel.evaluate(() => {
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  globalThis.requested = [];
  globalThis.failProbe = false;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...source,
    set (value) {
      globalThis.requested.push(value);
      source.set.call(this, globalThis.failProbe && value.includes('globe-probe') ? 'data:image/png;base64,AAAA' : value);
    },
  });
});
const pagesFor = (host) => panel.evaluate((wanted) => globalThis.requested.filter((href) => href.includes('/_favicon/') && href.includes(wanted)).map((href) => new URL(href).searchParams.get('pageUrl')), host);
const favs = () => panel.$$eval('.history-row', (rows) => rows.map((row) => ({ title: row.querySelector('.history-title').textContent, text: row.querySelector('.history-fav').textContent, hasIcon: row.querySelector('.history-fav').classList.contains('has-icon') })));
const settle = async () => {
  await panel.waitForFunction(() => globalThis.requested.length > 0);
  await panel.waitForTimeout(1200);
};

await panel.evaluate(() => { globalThis.failProbe = true; });
await seed(sw, [conv({ title: 'Flaky site', url: 'https://flaky.test/page', at: now - 1000 })]);
await openHistory(panel);
await settle();
ok('a chat keeps its letter when the globe sample cannot be loaded', JSON.stringify(await favs()) === JSON.stringify([{ title: 'Flaky site', text: 'F', hasIcon: false }]), JSON.stringify(await favs()));

await panel.evaluate(() => { globalThis.failProbe = false; });
await panel.click('#history-back');
await openHistory(panel);
await settle();
ok('a failed globe sample is requested again on the next render', await panel.evaluate(() => globalThis.requested.filter((href) => href.includes('globe-probe')).length) >= 2);
ok('a failed globe sample is retried and the letter stays for a site the browser has no icon for', JSON.stringify(await favs()) === JSON.stringify([{ title: 'Flaky site', text: 'F', hasIcon: false }]), JSON.stringify(await favs()));

await seed(sw, [
  conv({ title: 'Raw address', url: 'HTTPS://user:pw@Upper-Case.test/a/b?token=secret#part', at: now - 1000 }),
  ...Array.from({ length: 3 }, (_, index) => conv({ title: `Crowd ${index}`, url: `https://crowd.test/page${index}`, at: now - (index + 2) * 1000 })),
]);
await panel.click('#history-back');
await openHistory(panel);
await panel.waitForTimeout(1500);
const upper = await pagesFor('pper-case');
const crowd = await pagesFor('crowd.test');
const marks = await favs();
ok('an upper-case address alone on its origin is requested by its origin only', upper.length === 1 && upper[0] === 'https://upper-case.test/', JSON.stringify(upper));
ok('rows of one origin share a single favicon comparison', crowd.length === 1 && crowd[0] === 'https://crowd.test/', JSON.stringify(crowd));
ok('every row without a browser icon keeps the letter of its site', marks.length === 4 && marks.every((mark) => !mark.hasIcon && mark.text === (mark.title === 'Raw address' ? 'U' : 'C')), JSON.stringify(marks));
await context.close(); server.close();
