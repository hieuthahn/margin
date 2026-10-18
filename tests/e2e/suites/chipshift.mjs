import { setup, ok } from '../harness.mjs';
const { context, page, panel, server } = await setup({ model: 'diagram', storage: { barExpanded: true, firstAnswerAt: 1 } });
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.waitForSelector('.tips-need');
const boxes = () => panel.$$eval('.tips-need', (b) => b.map((x) => { const r = x.getBoundingClientRect(); const top = document.querySelector('.tool-tips').getBoundingClientRect().top; return [Math.round(r.x), Math.round(r.y - top), Math.round(r.width)]; }));
const before = JSON.stringify(await boxes());
let same = true;
for (const i of [1, 2, 3, 4, 0]) { await panel.click(`.tips-need >> nth=${i}`); await panel.waitForTimeout(150); const now = JSON.stringify(await boxes()); if (now !== before) { same = false; console.log(i, before, now); } }
ok('chips keep their size and place when picked', same); const hs = []; for (const i of [0, 1, 2, 3, 4]) { await panel.evaluate((n) => document.querySelectorAll('.tips-need')[n].click(), i); await panel.waitForTimeout(150); hs.push(await panel.$eval('.tool-tips', (e) => e.offsetHeight)); } console.log('card heights', hs);
for (const scheme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.screenshot({ path: `gc-empty-${scheme}.png`, clip: { x: 480, y: 0, width: 420, height: 900 } });
}
await panel.fill('#prompt', 'vẽ sơ đồ'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.diagram svg', { timeout: 20000 });
await page.screenshot({ path: 'gc-diagram-dark.png', clip: { x: 480, y: 0, width: 420, height: 900 } });
await context.close(); server.close();
