import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup();
const pageUrl = `http://127.0.0.1:${port}/fullpage`;
await page.goto(pageUrl);
await page.waitForTimeout(500);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');
await page.evaluate(() => window.scrollTo(0, 120));
const scrollBefore = await page.evaluate(() => window.scrollY);

const before = chats().length;
await panel.fill('#prompt', 'Phân loại toàn bộ bình luận');
await panel.press('#prompt', 'Enter');
for (let wait = 0; chats().length === before && wait < 200; wait++) await panel.waitForTimeout(100);
const sent = JSON.stringify(chats().at(-1)?.json.messages ?? []);

ok('comments loaded by repeated "Xem thêm bình luận" clicks arrive', ['LOADED-C1-1', 'LOADED-C2-3', 'LOADED-C3-2'].every((mark) => sent.includes(mark)), sent.slice(-600));
ok('the loader stops once the button disappears', !sent.includes('LOADED-C4'));
ok('hidden replies behind "Xem 2 phản hồi" arrive', sent.includes('HIDDEN-REPLY-A') && sent.includes('HIDDEN-REPLY-B'));
ok('a truncated comment behind "Xem thêm" arrives in full', sent.includes('EXPANDED-TEXT-ALPHA'));
ok('a "Tải thêm phản hồi" button inside an iframe is expanded too', sent.includes('FRAME-COMMENT-C'));
ok('earlier comments still arrive once each', sent.includes('COMMENT-ONE') && sent.split('REPLY-ONE').length === 2);
ok('the main article stays the article, not the grown comment list', sent.includes('Mô tả yêu cầu số 7') && sent.indexOf('Mô tả yêu cầu số 0') < sent.indexOf('Comments and replies'));
ok('decoys outside comments, submit buttons and open controls stay unclicked', await page.textContent('#decoys') === '0', await page.textContent('#decoys'));
ok('the page did not navigate', page.url() === pageUrl, page.url());
ok('the scroll position is restored', Math.abs(await page.evaluate(() => window.scrollY) - scrollBefore) <= 1, `${scrollBefore}`);
ok('the status line says how many controls were expanded', await panel.$$eval('.message.meta', (notes) => notes.some((note) => /expanded \d+/.test(note.textContent))) || sent.includes('expanded'), '');

await context.close();
server.close();
