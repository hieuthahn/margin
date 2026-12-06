import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
await panel.evaluate(() => {
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  globalThis.requested = [];
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...source,
    set (value) {
      globalThis.requested.push(value);
      source.set.call(this, value);
    },
  });
});
const now = Date.now();
await seed(sw, [conv({ title: 'Video', url: 'https://www.video-site.test/watch?v=abc', at: now - 1000 })]);
await sw.evaluate(() => chrome.storage.local.set({ historyGroupBy: 'site' }));
await openHistory(panel);
await panel.waitForSelector('.history-site');
await panel.waitForTimeout(1200);
const asked = await panel.evaluate(() => globalThis.requested.filter((href) => href.includes('/_favicon/') && href.includes('video-site')).map((href) => new URL(href).searchParams.get('pageUrl')));
const name = await panel.$eval('.history-site .history-group-name', (element) => element.textContent);
ok('a site heading still drops www from its name', name === 'video-site.test', name);
ok('a site heading asks the browser for the icon of the origin its chats were on, www included', asked.length > 0 && asked.every((page) => page === 'https://www.video-site.test/'), JSON.stringify(asked));
await context.close();
server.close();
