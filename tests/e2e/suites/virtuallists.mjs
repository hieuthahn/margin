import { setup, ok, panelUrl } from '../harness.mjs';

/**
 * Open a fixture page in a fresh browser with the panel, send a prompt and return what was sent and how long it took.
 * @param {string} path
 * @param {(page: import('playwright-core').Page) => Promise<void>} [prepare]
 * @returns {Promise<{ sent: string, ms: number, scrolls: { before: object, after: object }, url: string, pageUrl: string }>}
 */
async function ask (path, prepare = async () => {}) {
  const { context, sw, page, server, port, chats } = await setup();
  const pageUrl = `http://127.0.0.1:${port}${path}`;
  await page.goto(pageUrl);
  await page.waitForTimeout(300);
  await prepare(page);
  const where = () => page.evaluate(() => ({ window: scrollY, box: document.getElementById('box').scrollTop, self: document.getElementById('self')?.scrollTop ?? 0 }));
  const before = await where();
  await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
  const panel = await (await page.waitForSelector('#crest')).contentFrame();
  await panel.waitForSelector('.preset');
  const count = chats().length;
  const started = Date.now();
  await panel.fill('#prompt', 'Liệt kê mọi mục');
  await panel.press('#prompt', 'Enter');
  for (let wait = 0; chats().length === count && wait < 400; wait++) await panel.waitForTimeout(100);
  const ms = Date.now() - started;
  const sent = chats().length > count ? JSON.stringify(chats().at(-1).json.messages) : '';
  const after = await where();
  const url = page.url();
  await context.close();
  server.close();

  return { sent, ms, scrolls: { before, after }, url, pageUrl };
}

const lists = await ask('/virtual-lists', (page) => page.evaluate(() => { document.getElementById('box').scrollTop = 1200; document.getElementById('self').scrollTop = 500; scrollTo(0, 300); }));
const sent = lists.sent;
const ordered = (prefix, total) => Array.from({ length: total }, (_, i) => sent.lastIndexOf(`${prefix}-${i}:`)).every((at, i, all) => at > -1 && (i === 0 || at > all[i - 1]));
ok('every row of a list inside a scrolling box arrives in order', ordered('VROW', 100), sent.slice(-600));
ok('every row of a window-scrolled list with data-index arrives in order', ordered('WROW', 150));
ok('every row of a list whose rows sit straight in the scrolling box arrives in order', ordered('SROW', 60));
ok('a list that is fully in the page is not repeated', sent.split('PLAIN-5:').length === 2);
ok('the text after the lists still arrives', sent.includes('LIST-FOOTER'));
ok('the box and the window scroll back to where they were', Math.abs(lists.scrolls.after.box - lists.scrolls.before.box) <= 1 && Math.abs(lists.scrolls.after.window - lists.scrolls.before.window) <= 1 && Math.abs(lists.scrolls.after.self - lists.scrolls.before.self) <= 1, JSON.stringify(lists.scrolls));
ok('the page did not navigate', lists.url === lists.pageUrl);

const endless = await ask('/virtual-endless');
ok('a list that keeps growing stops and the prompt still goes out within 15 seconds', endless.sent.includes('ENDLESS-0:') && endless.ms < 15000, `${endless.ms}ms`);
ok('a list cut short by the time limit says it goes on', endless.sent.includes('(Margin stopped here; the list goes on)'));
ok('lists read to their end carry no such note', !sent.includes('Margin stopped here'));
const slow = await ask('/virtual-debounce');
ok('every row of a list that redraws 300 ms after scrolling stops arrives', Array.from({ length: 40 }, (_, i) => slow.sent.includes(`SLOW-${i}:`)).every(Boolean), (slow.sent.match(/SLOW-\\d+/g) ?? []).join(','));
ok('the growing list scrolls back to the top', endless.scrolls.after.box === 0, JSON.stringify(endless.scrolls));
