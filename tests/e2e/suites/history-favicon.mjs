import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
await seed(sw, [
  conv({ title: 'Raw address', url: 'HTTPS://user:pw@Unknown-Site.test/a/b?token=secret#part', at: Date.now() - 1000 }),
  conv({ title: 'Same site', url: 'https://unknown-site.test/other', at: Date.now() - 2000 }),
]);
await panel.evaluate(() => {
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  globalThis.requested = [];
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...source, set (value) { globalThis.requested.push(value); source.set.call(this, value); } });
});
await openHistory(panel);
await panel.waitForFunction(() => globalThis.requested.length > 0);
await panel.waitForTimeout(1200);
const state = await panel.evaluate(() => ({
  pages: globalThis.requested.filter((href) => href.includes('/_favicon/') && href.includes('nknown-site')).map((href) => new URL(href).searchParams.get('pageUrl')),
  favs: [...document.querySelectorAll('.history-row .history-fav')].map((fav) => ({ text: fav.textContent, hasIcon: fav.classList.contains('has-icon') })),
}));
ok('the favicon request uses only the origin of the stored address', state.pages.length > 0 && state.pages.every((page) => page === 'https://unknown-site.test/'), JSON.stringify(state.pages));
ok('a site the browser has no icon for keeps its letter instead of the generic globe', state.favs.length === 2 && state.favs.every((fav) => fav.text === 'U' && !fav.hasIcon), JSON.stringify(state.favs));
await context.close(); server.close();
