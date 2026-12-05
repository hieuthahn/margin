import { setup, ok, ext } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ storage: { barExpanded: true, role: ['developer'] } });
await sw.evaluate(() => chrome.storage.local.set({ browserTools: [{ id: 'crest', preset: 'crest', enabled: true }] }));
await panel.evaluate(() => {
  navigator.clipboard.writeText = async () => {};
});
await page.emulateMedia({ reducedMotion: 'no-preference' });

const trayAnimations = () => panel.evaluate(() => document.getAnimations()
  .filter((animation) => animation.effect?.target?.classList?.contains('preset-tray'))
  .map((animation) => ({ duration: animation.effect.getComputedTiming().duration, easing: animation.effect.getTiming().easing })));

await panel.waitForSelector('.preset-open');
await panel.evaluate(() => document.querySelector('.preset-open').click());
const opening = await trayAnimations();
ok('the skill list opens in 180ms with an ease-out', opening.length === 1 && opening[0].duration === 180 && opening[0].easing === 'cubic-bezier(0.23, 1, 0.32, 1)', JSON.stringify(opening));
await panel.waitForTimeout(400);
await panel.evaluate(() => document.querySelector('.preset-open').click());
const closing = await trayAnimations();
ok('the skill list closes faster than it opens and eases out', closing.length === 1 && closing[0].duration === 120 && closing[0].easing === 'cubic-bezier(0.23, 1, 0.32, 1)', JSON.stringify(closing));
await panel.waitForTimeout(500);

const viewFade = await panel.$eval('#chat-view', (view) => ({ name: getComputedStyle(view).animationName, duration: getComputedStyle(view).animationDuration }));
ok('views enter with an opacity-only 150ms fade', viewFade.name === 'block-in' && viewFade.duration === '0.15s', JSON.stringify(viewFade));

await panel.fill('#prompt', 'Câu một');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
await panel.waitForFunction(() => !document.body.classList.contains('busy'));
await panel.waitForTimeout(300);

const checkIcon = async () => {
  await panel.evaluate(() => document.querySelector('.reply-copy').click());
  await panel.waitForSelector('.reply-copy .done-icon');

  return panel.$eval('.reply-copy .done-icon', (icon) => getComputedStyle(icon).animationName);
};
const copyMoving = await checkIcon();
ok('copy check icon runs icon-done-in', copyMoving === 'icon-done-in', copyMoving);
await panel.waitForFunction(() => !document.querySelector('.reply-copy .done-icon'), null, { timeout: 4000 });

const scrollBehavior = () => panel.evaluate(() => {
  const thread = document.getElementById('thread');
  let behavior = '';
  thread.scrollTo = (options) => {
    behavior = options.behavior;
  };
  document.querySelector('.jump').click();

  return behavior;
});
ok('jump scrolls smoothly when motion is allowed', (await scrollBehavior()) === 'smooth');

const jumpOffset = () => panel.$eval('.jump', (jump) => {
  const parent = jump.offsetParent.getBoundingClientRect();
  const box = jump.getBoundingClientRect();
  const parentCenter = parent.left + jump.offsetParent.clientLeft + jump.offsetParent.clientWidth / 2;

  return { offset: Math.abs(box.left + box.width / 2 - parentCenter), transform: getComputedStyle(jump).transform };
});
const centered = await jumpOffset();
ok('jump is centered when motion is allowed', centered.offset <= 1, JSON.stringify(centered));

await page.emulateMedia({ reducedMotion: 'reduce' });
await panel.waitForTimeout(400);
const reducedJump = await jumpOffset();
ok('jump stays centered under reduced motion', reducedJump.offset <= 1 && reducedJump.transform === 'none', JSON.stringify(reducedJump));
ok('jump scrolls without smoothing under reduced motion', (await scrollBehavior()) === 'auto');
const copyStill = await checkIcon();
ok('copy check icon only fades under reduced motion', copyStill === 'block-in', copyStill);

await panel.click('#tools-chip');
await panel.waitForSelector('#tools-pop:popover-open');
const stillPop = await panel.$eval('#tools-pop', (pop) => ({ property: getComputedStyle(pop).transitionProperty, transform: getComputedStyle(pop).transform }));
ok('tools popover has no transform transition under reduced motion', !/transform|all/.test(stillPop.property) && /opacity/.test(stillPop.property), JSON.stringify(stillPop));
await page.keyboard.press('Escape');
await page.emulateMedia({ reducedMotion: 'no-preference' });
await panel.waitForTimeout(300);
await panel.click('#tools-chip');
await panel.waitForSelector('#tools-pop:popover-open');
const movingPop = await panel.$eval('#tools-pop', (pop) => getComputedStyle(pop).transitionProperty);
ok('tools popover keeps its transform transition when motion is allowed', /transform/.test(movingPop), movingPop);
await page.keyboard.press('Escape');

const resizeFrame = async (width) => {
  await page.evaluate((px) => {
    document.getElementById('crest').style.width = `${px}px`;
  }, width);
  await panel.waitForTimeout(150);
};
await resizeFrame(300);
const narrowRow = await panel.$eval('.preset-row', (row) => ({ overflow: row.scrollWidth > row.clientWidth, right: Math.max(...[...row.children].map((item) => item.getBoundingClientRect().right)), width: document.documentElement.clientWidth }));
ok('in a chat the skill row fits a 300px panel without scrolling', !narrowRow.overflow && narrowRow.right <= narrowRow.width, JSON.stringify(narrowRow));
await resizeFrame(420);
await panel.click('#toggle-history');
await panel.waitForSelector('.history-row');
const history = await panel.$$eval('.history-row, .history-group', (items) => items.map((item) => ({ name: getComputedStyle(item).animationName, delay: getComputedStyle(item).animationDelay })));
ok('history items appear at once with no animation delay', history.length > 0 && history.every((item) => item.name === 'none' && item.delay === '0s'), JSON.stringify(history));
await panel.click('#history-back');

const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html#general`);
await options.waitForSelector('#language .dd-trigger');
await options.setViewportSize({ width: 640, height: 800 });
const glides = () => options.evaluate(() => document.getAnimations().filter((animation) => animation.transitionProperty === 'transform' && animation.effect?.target?.classList?.contains('dd-pop')).length);
await options.focus('#language .dd-trigger');
await options.keyboard.press('ArrowDown');
await options.waitForSelector('.dd-pop:popover-open');
await options.waitForTimeout(300);
await options.keyboard.press('ArrowDown');
ok('keyboard moves jump the dropdown highlight', (await glides()) === 0);
await options.waitForTimeout(300);
const target = await options.evaluate(() => {
  const rect = document.querySelectorAll('.dd-pop:popover-open .dd-opt')[4].getBoundingClientRect();

  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
});
await options.mouse.move(target.x - 20, target.y - 20);
await options.mouse.move(target.x, target.y, { steps: 4 });
ok('hover keeps the dropdown highlight glide', (await glides()) > 0);

await context.close();
server.close();
