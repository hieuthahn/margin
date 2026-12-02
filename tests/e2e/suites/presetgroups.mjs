import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, chats } = await setup();
await panel.waitForSelector('.preset-group');
ok('the first four built-ins start pinned', (await panel.$$eval('.preset', (b) => b.map((x) => x.dataset.preset))).join() === 'summary,requirements,design,tasks');
ok('a developer sees only the development set', (await panel.$$eval('.preset-group', (b) => b.map((x) => x.dataset.group))).join() === 'dev');
await panel.click('.preset-group[data-group="dev"]');
await panel.waitForTimeout(700);
ok('a set opens as a popover above its toggle, aligned to its left edge', await panel.evaluate(() => {
  const toggle = document.querySelector('.preset-group[data-group="dev"]').getBoundingClientRect();
  const tray = document.querySelector('.preset-tray').getBoundingClientRect();
  return Math.abs(tray.left - toggle.left) <= 1 && tray.bottom <= toggle.top && toggle.top - tray.bottom <= 8 && tray.width >= 200;
}));
ok('every skill row shows an icon tile before its label', await panel.$$eval('.preset-tray .preset-run', (runs) => runs.length === 4 && runs.every((run) => {
  const icon = run.querySelector('.preset-icon')?.getBoundingClientRect();
  const label = run.querySelector('.preset-label').getBoundingClientRect();
  return icon && Math.round(icon.width) === 24 && icon.right <= label.left && run.querySelector('.preset-icon svg');
})));
ok('the rows stack in one column with the pin at the right end', await panel.$$eval('.preset-tray .preset-item', (items) => items.every((item, index) => {
  const box = item.getBoundingClientRect();
  const pin = item.querySelector('.preset-pin').getBoundingClientRect();
  const prev = items[index - 1]?.getBoundingClientRect();
  return (!prev || Math.abs(prev.left - box.left) < 1 && prev.bottom <= box.top + 1) && box.right - pin.right < 6;
})));
await page.locator('#crest').screenshot({ path: 'preset-groups-lone.png' });
await panel.press('.preset-group[data-group="dev"]', 'Escape');
await panel.waitForTimeout(400);
await sw.evaluate(() => chrome.storage.local.set({ role: ['developer', 'freelancer', 'designer'] }));
await panel.waitForFunction(() => document.querySelectorAll('.preset-group').length === 3, null, { timeout: 5000 }).catch(() => {});
const groups = await panel.$$eval('.preset-group', (b) => b.map((x) => x.dataset.group));
ok('picked roles show their sets in their order', groups.join() === 'dev,freelance,design', groups.join());
ok('each set shows how many skills it holds', (await panel.textContent('.preset-group[data-group="dev"] .preset-count')) === '4');

await panel.click('.preset-group[data-group="dev"]');
const moving = await panel.$eval('.preset-tray', (tray) => tray.getAnimations().map((animation) => animation.effect.getKeyframes()[0].transform));
ok('opening a set scales the popover in from its toggle', moving.length === 1 && moving[0].includes('scale(0.96)'), JSON.stringify(moving));
ok('the set marks itself open', (await panel.getAttribute('.preset-group[data-group="dev"]', 'aria-expanded')) === 'true');
await panel.waitForTimeout(700);
ok('the popover grows from the middle of its toggle', await panel.evaluate(() => {
  const toggle = document.querySelector('.preset-group[data-group="dev"]').getBoundingClientRect();
  const tray = document.querySelector('.preset-tray');
  const [x, y] = getComputedStyle(tray).transformOrigin.split(' ').map(parseFloat);
  const box = tray.getBoundingClientRect();
  return Math.abs(box.left + x - (toggle.left + toggle.width / 2)) <= 2 && Math.abs(y - box.height) <= 2;
}));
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
ok('a set in the middle keeps its popover inside the window', await panel.evaluate(() => { const box = document.querySelector('.preset-tray').getBoundingClientRect(); return box.left >= 0 && box.right <= document.documentElement.clientWidth && box.top >= 0; }));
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
  const before = Number(getComputedStyle(document.querySelector('.preset-tray:not(.is-leaving)')).opacity);
  document.querySelector('.preset-group[data-group="freelance"]').click();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const after = Number(getComputedStyle(document.querySelector('.preset-tray.is-leaving')).opacity);
  return { before, after };
});
ok('closing a set mid-open turns back from where it is, without a flash', reversal.after <= reversal.before + 0.02, JSON.stringify(reversal));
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
const calm = await panel.$eval('.preset-tray', (tray) => tray.getAnimations().flatMap((animation) => animation.effect.getKeyframes()).filter((frame) => frame.transform).length);
ok('reduced motion opens a set with a fade only', calm === 0, String(calm));
await panel.press('.preset-group[data-group="design"]', 'Escape');
await panel.waitForFunction(() => !document.querySelector('.preset-tray'), null, { timeout: 3000 }).catch(() => {});
await panel.focus('.preset-group[data-group="dev"]');
await page.keyboard.press('Enter');
ok('opening a set from the keyboard moves focus to its first skill', await panel.evaluate(() => document.activeElement === document.querySelector('.preset-tray .preset-run')));
await page.keyboard.press('ArrowDown');
ok('ArrowDown moves to the next skill', await panel.evaluate(() => document.activeElement === document.querySelectorAll('.preset-tray .preset-run')[1]));
await page.keyboard.press('ArrowUp');
await page.keyboard.press('ArrowUp');
ok('ArrowUp from the first skill wraps to the last', await panel.evaluate(() => { const runs = document.querySelectorAll('.preset-tray .preset-run'); return document.activeElement === runs[runs.length - 1]; }));
await context.close(); server.close();
