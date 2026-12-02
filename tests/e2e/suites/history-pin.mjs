import { setup, ok, panelUrl, reloadPanel } from '../harness.mjs';
import { conv, DAY, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server, port } = await setup();
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const waitDone = (frame) => frame.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
const heads = (frame) => frame.$$eval('.history-group', (all) => all.map((heading) => heading.querySelector('.history-group-name').textContent));

const old = [conv({ title: 'Older A', at: Date.now() - 1000 }), conv({ title: 'Older B', at: Date.now() - 2000 })];
await seed(sw, old);
const before = JSON.stringify(await stored());
await openHistory(panel);
ok('conversations saved before pinning existed load unchanged', (await panel.$$('.history-row')).length === 2 && JSON.stringify(await stored()) === before && (await heads(panel)).join() === 'Hôm nay');
await panel.click('.history-row[data-id="seed-1"] .history-item');
await panel.waitForSelector('.message.user');
ok('opening an old conversation does not write it', JSON.stringify(await stored()) === before);
await panel.click('#toggle-history');

await panel.hover('.history-row[data-id="seed-2"]');
await panel.click('.history-row[data-id="seed-2"] .history-pin');
await panel.waitForFunction(() => document.querySelector('.history-group-name')?.textContent === 'Đã ghim');
const [first, second] = await stored();
const pinnedRecord = [first, second].find((entry) => entry.id === 'seed-2');
const untouched = [first, second].find((entry) => entry.id === 'seed-1');
ok('pinning stores pinned: true without touching the revision or the time', pinnedRecord.pinned === true && pinnedRecord.rev === old[1].rev && pinnedRecord.updatedAt === old[1].updatedAt && JSON.stringify(untouched) === JSON.stringify(JSON.parse(before).find((entry) => entry.id === 'seed-1')));
ok('the pinned conversation moves to the top group and the button says Unpin', await panel.$eval('.history-row[data-id="seed-2"] .history-pin', (button) => button.getAttribute('aria-pressed') === 'true' && button.getAttribute('aria-label').startsWith('Bỏ ghim')) && (await heads(panel)).join() === 'Đã ghim,Hôm nay');
ok('focus stays on the pin button after the list redraws', await panel.evaluate(() => document.activeElement?.classList.contains('history-pin') && document.activeElement.closest('.history-row').dataset.id === 'seed-2'));

await reloadPanel(sw, panel);
await panel.waitForSelector('.preset');
await openHistory(panel);
ok('the pin survives a reload', (await heads(panel))[0] === 'Đã ghim' && await panel.$eval('.history-group + .history-row', (row) => row.dataset.id) === 'seed-2');

await panel.hover('.history-row[data-id="seed-2"]');
await panel.click('.history-row[data-id="seed-2"] .history-delete');
await panel.waitForSelector('.history-undo');
await panel.click('.history-undo-button');
await panel.waitForSelector('.history-row[data-id="seed-2"]');
ok('undoing a delete keeps the pin', (await stored()).find((entry) => entry.id === 'seed-2')?.pinned === true);

await panel.hover('.history-row[data-id="seed-2"]');
await panel.click('.history-row[data-id="seed-2"] .history-pin');
await panel.waitForFunction(() => !document.querySelector('.history-group-name')?.textContent.includes('ghim'));
ok('unpinning removes the key', !('pinned' in ((await stored()).find((entry) => entry.id === 'seed-2'))));

await seed(sw, []);
await panel.click('#history-back');
await panel.fill('#prompt', 'Original idle question');
await panel.press('#prompt', 'Enter');
await waitDone(panel);
const [writing] = await stored();
const page2 = await context.newPage();
await page2.goto(`http://localhost:${port}/page`);
await page2.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw, 2));
const panel2 = await (await page2.waitForSelector('#crest')).contentFrame();
await panel2.waitForSelector('.preset');
await openHistory(panel2);
await panel2.click(`.history-row[data-id="${writing.id}"] .history-item`);
await panel2.waitForSelector('.message.user');
ok('the second panel shows the conversation read-only', await panel2.$eval('#read-only-bar, .read-only-bar', (bar) => !bar.hidden).catch(async () => panel2.evaluate(() => document.body.classList.contains('read-only'))));
await panel2.click('#toggle-history');
await panel2.hover(`.history-row[data-id="${writing.id}"]`);
await panel2.click(`.history-row[data-id="${writing.id}"] .history-pin`);
await panel2.waitForFunction(() => document.querySelector('.history-group-name')?.textContent === 'Đã ghim');
ok('a read-only panel can pin without taking the claim', (await stored())[0].pinned === true && (await stored())[0].messages.length === 2 && await panel2.evaluate(() => document.body.classList.contains('read-only')));
await panel.fill('#prompt', 'Second question from the writer');
await panel.press('#prompt', 'Enter');
await waitDone(panel);
const after = (await stored()).find((entry) => entry.id === writing.id);
ok('the writing panel keeps saving and the pin made elsewhere survives its saves', after.messages.length === 4 && after.pinned === true, JSON.stringify({ n: after.messages.length, pinned: after.pinned }));

await page2.close();
const crowd = Array.from({ length: 299 }, (_, index) => conv({ title: `Filler ${index}`, at: Date.now() - (index + 1) * 60000 }));
await seed(sw, [...crowd, conv({ title: 'Ancient pinned', at: Date.now() - 400 * DAY, pinned: true })]);
await panel.click('#new-chat');
await panel.fill('#prompt', 'A new chat past the storage limit');
await panel.press('#prompt', 'Enter');
await waitDone(panel);
const capped = await stored();
ok('the storage limit drops the oldest unpinned conversation, never a pinned one', capped.length === 300 && capped.some((entry) => entry.title === 'Ancient pinned') && !capped.some((entry) => entry.title === 'Filler 298'), `${capped.length}`);
await context.close(); server.close();
