import { setup, ok, reloadPanel } from '../harness.mjs';
const errors = [];
{
  const { context, sw, page, panel, server } = await setup({ model: 'tasks' });
  page.on('pageerror', (e) => errors.push(e.message));
  await panel.click('.shortcut-dismiss').catch(() => {});
  await panel.fill('#prompt', 'Liệt kê việc'); await panel.press('#prompt', 'Enter');
  await panel.waitForSelector('.reply-share');
  ok('share sits right after copy and copy image', await panel.$eval('.reply-copy', (b) => b.nextElementSibling.classList.contains('reply-image') && b.nextElementSibling.nextElementSibling.classList.contains('reply-share')));
  ok('share is icon only with name', (await panel.textContent('.reply-share')).trim() === '' && (await panel.getAttribute('.reply-share', 'title')) === 'Chia sẻ');
  const boxes = await panel.$$('.message.assistant .task-check');
  ok('three task checkboxes, enabled', boxes.length === 3 && !(await panel.$$eval('.message.assistant .task-check', (b) => b.some((x) => x.disabled))));
  ok('task items have no bullet', await panel.$eval('.task-item', (li) => getComputedStyle(li).listStyleType === 'none'));
  await boxes[0].click();
  await panel.waitForTimeout(300);
  const stored = await panel.evaluate(async () => { const all = await chrome.storage.local.get(null); return JSON.stringify(all); });
  ok('tick persists in history', stored.includes('- [x] Dùng REA') && stored.includes('- [ ] trong code'));
  ok('checked item is struck through', await panel.$eval('.task-item', (li) => getComputedStyle(li).textDecorationLine.includes('line-through')));
  await panel.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
  await panel.click('.reply-copy');
  ok('copy returns ticked markdown', (await panel.evaluate(() => window.copied)).includes('- [x] Dùng REA'));
  const b = await panel.locator('.message.assistant').boundingBox();
  await page.screenshot({ path: 'replyx-tasks.png', clip: { x: 480, y: b.y - 6, width: 420, height: b.height + 12 }, scale: 'device' });
  await page.emulateMedia({ colorScheme: 'dark' }); await panel.waitForTimeout(150);
  await page.screenshot({ path: 'tasks-dark.png', clip: { x: 480, y: b.y - 6, width: 420, height: b.height + 12 }, scale: 'device' });
  await page.emulateMedia({ colorScheme: 'light' });
  // reopen from history keeps tick
  await panel.click('#new-chat').catch(() => {});
  await reloadPanel(sw, panel); await panel.waitForSelector('#prompt');
  await panel.click('#toggle-history');
  await panel.waitForSelector('.history-title'); const item = await panel.$('.history-title');
  if (item) { await item.click(); await panel.waitForSelector('.task-check'); ok('reopened reply keeps the tick and stays tickable', await panel.$eval('.task-check', (b) => b.checked && !b.disabled)); }
  else console.log('SKIP history reopen (selector unknown)');
  await context.close(); server.close();
}
{
  const { context, page, panel, server } = await setup({ model: 'diagramslow' });
  page.on('pageerror', (e) => errors.push(e.message));
  await panel.click('.shortcut-dismiss').catch(() => {});
  await panel.evaluate(() => {
    window.tops = [];
    const tick = () => {
      const skeleton = document.querySelector('.message.assistant .diagram-skeleton');
      if (skeleton) window.skeletonHeight = skeleton.getBoundingClientRect().height;
      const msg = document.querySelector('.message.assistant');
      const p = msg && [...msg.querySelectorAll('p')].find((x) => x.textContent.startsWith('Đoạn sau'));
      if (p) window.tops.push({ skeleton: Boolean(msg.querySelector('.diagram-skeleton')), top: Math.round(p.getBoundingClientRect().top - msg.getBoundingClientRect().top) });
      requestAnimationFrame(tick);
    };
    tick();
  });
  await panel.fill('#prompt', 'Vẽ'); await panel.press('#prompt', 'Enter');
  await panel.waitForSelector('.diagram-skeleton', { timeout: 10000 });
  ok('skeleton shows while the fence streams', true);
  ok('raw mermaid code hidden while pending', await panel.$$eval('.message.assistant .code-block[data-language="mermaid"]', (bs) => bs.every((b) => b.hidden)));
  const shot = await panel.locator('.diagram-skeleton').boundingBox() ?? await panel.locator('.diagram').boundingBox();
  await page.screenshot({ path: 'skeleton.png', clip: { x: 480, y: shot.y - 40, width: 420, height: shot.height + 80 }, scale: 'device' });
  await panel.waitForSelector('.diagram svg', { timeout: 20000 });
  const midStream = await panel.evaluate(() => document.body.classList.contains('busy'));
  ok('diagram draws before the reply ends', midStream);
  const h = await panel.evaluate(() => { const f = document.querySelector('.diagram'); return { fig: f.getBoundingClientRect().height, svg: f.querySelector('svg').getBoundingClientRect().height }; });
  console.log('TD diagram height', JSON.stringify(h));
  await panel.waitForSelector('.reply-copy');
  const tops = await panel.evaluate(() => window.tops);
  const held = await panel.evaluate(() => window.skeletonHeight);
  ok('diagram lands within 24px of the space held for it', held !== undefined && Math.abs(h.fig - held) < 24, `${held} -> ${h.fig}`);
  const before = tops.filter((x) => x.skeleton).at(-1)?.top; const after = tops.at(-1)?.top;
  ok('text below the diagram moves under 24px when it draws', before === undefined || Math.abs(after - before) < 24, `${before} -> ${after}`);
  ok('no skeleton left', (await panel.$$('.diagram-skeleton')).length === 0);
  await context.close(); server.close();
}
ok('no page errors', errors.length === 0, errors.join(' | '));
