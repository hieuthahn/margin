import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, chats } = await setup();
await panel.waitForSelector('.preset-group');
ok('the first four built-ins start pinned', (await panel.$$eval('.preset', (b) => b.map((x) => x.dataset.preset))).join() === 'summary,requirements,design,tasks');
ok('a developer sees only the development set', (await panel.$$eval('.preset-group', (b) => b.map((x) => x.dataset.group))).join() === 'dev');
await panel.click('.preset-group[data-group="dev"]');
await panel.waitForTimeout(700);
ok('a lone set sits in the middle so its cone is balanced', await panel.evaluate(() => {
  const toggle = document.querySelector('.preset-group[data-group="dev"]').getBoundingClientRect();
  const row = document.querySelector('.preset-tray .preset-row').getBoundingClientRect();
  return Math.abs((toggle.left + toggle.right) / 2 - (row.left + row.right) / 2) < 24;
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
const cone = await panel.evaluate(() => {
  const rows = [...document.querySelectorAll('.preset-tray .preset-row')].map((row) => ({ count: row.children.length, width: Math.round(row.getBoundingClientRect().width) }));
  return { rows, above: document.querySelector('.preset-tray .preset-row:last-child').getBoundingClientRect().bottom <= document.querySelector('.preset-groups').getBoundingClientRect().top };
});
ok('the set opens upward as a cone, each row wider than the one below', cone.above && cone.rows.length === 2 && cone.rows.every((row, i, all) => i === all.length - 1 || (row.count >= all[i + 1].count && row.width > all[i + 1].width)), JSON.stringify(cone));
ok('the beam has soft sides', await panel.$eval('.preset-beam', (beam) => getComputedStyle(beam).filter.includes('blur') && getComputedStyle(beam, '::before').clipPath.startsWith('polygon')));
ok('the set stays inside the window', await panel.evaluate(() => [...document.querySelectorAll('.preset-tray .preset-item')].every((item) => { const box = item.getBoundingClientRect(); return box.left >= 0 && box.right <= document.documentElement.clientWidth; })));
ok('items in a row sit close together', await panel.evaluate(() => [...document.querySelectorAll('.preset-tray .preset-row')].every((row) => [...row.children].every((item, index, all) => index === 0 || item.getBoundingClientRect().left - all[index - 1].getBoundingClientRect().right <= 8))));
await panel.evaluate(() => { document.querySelector('.preset-tray').dataset.mark = '1'; window.dispatchEvent(new Event('focus')); });
await panel.waitForTimeout(400);
ok('a panel refresh keeps the open tray instead of rebuilding it', await panel.$eval('.preset-tray', (tray) => tray.dataset.mark === '1'));
await page.locator('#crest').screenshot({ path: 'preset-groups.png' });
await panel.click('.preset-group[data-group="freelance"]');
await panel.waitForTimeout(700);
ok('switching sets leaves one tray', (await panel.$$('.preset-tray')).length === 1 && (await panel.getAttribute('.preset-tray', 'data-group')) === 'freelance');
await page.locator('#crest').screenshot({ path: 'preset-groups-middle.png' });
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
