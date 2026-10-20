import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, chats } = await setup();
await panel.waitForSelector('.preset-group');
ok('the first four built-ins start pinned', (await panel.$$eval('.preset', (b) => b.map((x) => x.dataset.preset))).join() === 'summary,requirements,design,tasks');
ok('a developer sees only the development set', (await panel.$$eval('.preset-group', (b) => b.map((x) => x.dataset.group))).join() === 'dev');
await panel.click('.preset-group[data-group="dev"]');
await panel.waitForTimeout(700);
ok('a lone set at the edge still opens a fan balanced over its toggle', await panel.evaluate(() => {
  const toggle = document.querySelector('.preset-group[data-group="dev"]').getBoundingClientRect();
  const items = [...document.querySelectorAll('.preset-tray .preset-item')].map((item) => item.getBoundingClientRect());
  const toggleLeft = toggle.left < 40;
  const left = Math.min(...items.map((box) => box.left));
  const right = Math.max(...items.map((box) => box.right));
  return toggleLeft && left < toggle.right && right > toggle.right + 100;
}));
await page.locator('#crest').screenshot({ path: 'preset-groups-lone.png' });
await panel.press('.preset-group[data-group="dev"]', 'Escape');
await panel.waitForTimeout(400);
await sw.evaluate(() => chrome.storage.local.set({ role: ['developer', 'freelancer', 'designer'] }));
await panel.waitForFunction(() => document.querySelectorAll('.preset-group').length === 3, null, { timeout: 5000 }).catch(() => {});
const groups = await panel.$$eval('.preset-group', (b) => b.map((x) => x.dataset.group));
ok('picked roles show their sets in their order', groups.join() === 'dev,freelance,design', groups.join());
ok('each set shows how many skills it holds', (await panel.textContent('.preset-group[data-group="dev"] .preset-count')) === '4');

await panel.click('.preset-group[data-group="dev"]');
const moving = await panel.$$eval('.preset-item', (items) => items.filter((item) => item.getAnimations().length > 0).length);
ok('opening a set fans its skills out', moving === 4, String(moving));
ok('the set marks itself open', (await panel.getAttribute('.preset-group[data-group="dev"]', 'aria-expanded')) === 'true');
await panel.waitForTimeout(700);
const fan = await panel.evaluate(() => {
  const boxes = [...document.querySelectorAll('.preset-tray .preset-item')].map((item) => ({ box: item.getBoundingClientRect(), ring: item.dataset.ring }));
  const toggles = document.querySelector('.preset-groups').getBoundingClientRect();
  const apart = boxes.every((a, i) => boxes.every((b, j) => j <= i || a.box.right <= b.box.left || b.box.right <= a.box.left || a.box.bottom <= b.box.top || b.box.bottom <= a.box.top));
  const inner = boxes.filter((b) => b.ring === '0').length;
  return { count: boxes.length, inner, above: boxes.every((b) => b.box.bottom <= toggles.top), apart };
});
ok('the set opens upward as a fan with no overlaps', fan.above && fan.apart, JSON.stringify(fan));
ok('the fan splits its items evenly between two rings', fan.count === 4 && fan.inner === 2, JSON.stringify(fan));
ok('the light fades out before every edge of its box', await panel.$eval('.preset-beam', (beam) => getComputedStyle(beam).maskImage.startsWith('radial-gradient(closest-side')));
ok('the light is a soft glow with a narrow ray from the toggle', await panel.$eval('.preset-beam', (beam) => getComputedStyle(beam).backgroundImage.startsWith('radial-gradient') && getComputedStyle(beam, '::before').backgroundImage.includes('conic-gradient') && parseFloat(beam.parentElement.style.getPropertyValue('--beam-span')) <= 80));
const controls = await panel.evaluate(() => {
  const pin = document.querySelector('.preset-pin');
  const run = pin.previousElementSibling;
  return { gap: pin.getBoundingClientRect().left - run.getBoundingClientRect().right, pin: Math.round(pin.getBoundingClientRect().height), opacity: Number(getComputedStyle(pin).opacity), toggle: Math.round(document.querySelector('.preset-group').getBoundingClientRect().height), preset: Math.round(document.querySelector('.preset').getBoundingClientRect().height) };
});
ok('the pin sits apart from the run button and stays legible', controls.gap >= 4 && controls.pin >= 28 && controls.opacity >= 0.8, JSON.stringify(controls));
ok('set toggles match the height of the pinned skills', controls.toggle === controls.preset, JSON.stringify(controls));
ok('the set stays inside the window', await panel.evaluate(() => [...document.querySelectorAll('.preset-tray .preset-item')].every((item) => { const box = item.getBoundingClientRect(); return box.left >= 0 && box.right <= document.documentElement.clientWidth; })));
await panel.evaluate(() => { document.querySelector('.preset-tray').dataset.mark = '1'; window.dispatchEvent(new Event('focus')); });
await panel.waitForTimeout(400);
ok('a panel refresh keeps the open tray instead of rebuilding it', await panel.$eval('.preset-tray', (tray) => tray.dataset.mark === '1'));
await page.locator('#crest').screenshot({ path: 'preset-groups.png' });
await panel.click('.preset-group[data-group="freelance"]');
await panel.waitForTimeout(700);
ok('switching sets leaves one tray', (await panel.$$('.preset-tray')).length === 1 && (await panel.getAttribute('.preset-tray', 'data-group')) === 'freelance');
ok('a three-item set keeps its items apart', await panel.evaluate(() => { const boxes = [...document.querySelectorAll('.preset-tray .preset-item')].map((item) => item.getBoundingClientRect()); return boxes.every((a, i) => boxes.every((b, j) => j <= i || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)); }));
await page.locator('#crest').screenshot({ path: 'preset-groups-middle.png' });
await panel.click('.preset-group[data-group="design"]');
await panel.waitForTimeout(700);
await page.locator('#crest').screenshot({ path: 'preset-groups-four.png' });
await page.emulateMedia({ colorScheme: 'dark' });
await panel.waitForTimeout(300);
await page.locator('#crest').screenshot({ path: 'preset-groups-dark.png' });
await page.emulateMedia({ colorScheme: 'light' });
await panel.click('.preset-group[data-group="dev"]');
await panel.waitForTimeout(700);

await panel.click('.preset-pin[data-pin="review"]');
await panel.waitForFunction(() => document.querySelector('.preset[data-preset="review"]'), null, { timeout: 3000 }).catch(() => {});
await panel.waitForTimeout(60);
ok('a new pin pops into the top row', (await panel.$eval('.preset[data-preset="review"]', (b) => b.getAnimations().length)) > 0);
ok('pinning puts the skill in the top row', await panel.$('.preset[data-preset="review"]') !== null);
ok('the pin shows pressed', (await panel.getAttribute('.preset-pin[data-pin="review"]', 'aria-pressed')) === 'true');
ok('the pin is kept', (await sw.evaluate(() => chrome.storage.local.get('skillPins'))).skillPins?.review === true);
await panel.click('.preset-pin[data-pin="tasks"]');
await panel.waitForFunction(() => !document.querySelector('.preset[data-preset="tasks"]'), null, { timeout: 3000 }).catch(() => {});
ok('unpinning a default takes it off the top row', await panel.$('.preset[data-preset="tasks"]') === null);

await panel.press('.preset-run[data-preset="debug"]', 'Escape');
await panel.waitForFunction(() => !document.querySelector('.preset-tray'), null, { timeout: 3000 }).catch(() => {});
ok('Escape folds the set and returns focus to its toggle', await panel.$('.preset-tray') === null && await panel.evaluate(() => document.activeElement?.dataset.group === 'dev'));

const reversal = await panel.evaluate(async () => {
  document.querySelector('.preset-group[data-group="freelance"]').click();
  await new Promise((resolve) => setTimeout(resolve, 140));
  const before = [...document.querySelectorAll('.preset-tray:not(.is-leaving) .preset-item')].map((item) => Number(getComputedStyle(item).opacity));
  document.querySelector('.preset-group[data-group="freelance"]').click();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const after = [...document.querySelectorAll('.preset-tray.is-leaving .preset-item')].map((item) => Number(getComputedStyle(item).opacity));
  return { before, after };
});
ok('closing a set mid-open turns back from where it is, without a flash', reversal.after.length === 3 && reversal.after.every((value, index) => value <= reversal.before[index] + 0.02), JSON.stringify(reversal));
await panel.waitForTimeout(400);
await panel.click('.preset-group[data-group="freelance"]');
await panel.click('.preset-run[data-preset="redflags"]');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 1, null, { timeout: 15000 });
ok('a skill runs from its set', JSON.stringify(chats().at(-1).json.messages.at(-1).content).includes('Screen this client brief'));

await panel.click('#new-chat');
await panel.click('.preset-group[data-group="dev"]');
await panel.click('#prompt');
await panel.waitForFunction(() => !document.querySelector('.preset-tray'), null, { timeout: 3000 }).catch(() => {});
ok('a click outside folds the set', await panel.$('.preset-tray') === null);
await page.emulateMedia({ reducedMotion: 'reduce' });
await panel.click('.preset-group[data-group="design"]');
ok('reduced motion opens a set without animation', (await panel.$$eval('.preset-item', (items) => items.filter((item) => item.getAnimations().length > 0).length)) === 0);
await context.close(); server.close();
