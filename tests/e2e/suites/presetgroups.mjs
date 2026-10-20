import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, chats } = await setup();
await panel.waitForSelector('.preset-group');
ok('the first four built-ins start pinned', (await panel.$$eval('.preset', (b) => b.map((x) => x.dataset.preset))).join() === 'summary,requirements,design,tasks');
const groups = await panel.$$eval('.preset-group', (b) => b.map((x) => x.dataset.group));
ok('a developer sees the development set first', groups.join() === 'dev,read,analyst,design,freelance', groups.join());
ok('each set shows how many skills it holds', (await panel.textContent('.preset-group[data-group="dev"] .preset-count')) === '4');

await panel.click('.preset-group[data-group="dev"]');
const moving = await panel.$$eval('.preset-item', (items) => items.filter((item) => item.getAnimations().length > 0).length);
ok('opening a set fans its skills out', moving === 4, String(moving));
ok('the set marks itself open', (await panel.getAttribute('.preset-group[data-group="dev"]', 'aria-expanded')) === 'true');
await panel.waitForTimeout(700);
const layout = await panel.$$eval('.preset-row', (rows) => rows.map((row) => ({ count: row.children.length, left: Math.round(row.firstElementChild.getBoundingClientRect().left), top: Math.round(row.getBoundingClientRect().top) })));
ok('the skills sit in two staggered rows', layout.length === 2 && layout[0].count === 2 && layout[1].count === 2 && layout[1].left > layout[0].left && layout[1].top > layout[0].top, JSON.stringify(layout));
await panel.locator('#presets').screenshot({ path: 'preset-groups.png' });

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
await page.emulateMedia({ reducedMotion: 'reduce' });
await panel.click('.preset-group[data-group="design"]');
ok('reduced motion opens a set without animation', (await panel.$$eval('.preset-item', (items) => items.filter((item) => item.getAnimations().length > 0).length)) === 0);
await context.close(); server.close();
