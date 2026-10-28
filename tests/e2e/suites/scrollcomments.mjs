import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup();
const pageUrl = `http://127.0.0.1:${port}/scroll-comments`;
await page.goto(pageUrl);
await page.waitForTimeout(500);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');
await page.evaluate(() => window.scrollTo(0, 80));
const scrollBefore = await page.evaluate(() => ({ window: window.scrollY, panel: document.querySelector('.comments-panel').scrollTop }));
ok('the window list starts without the lazy comments', !(await page.textContent('body')).includes('SCROLL-W1-1'));

const before = chats().length;
await panel.fill('#prompt', 'Tổng hợp mọi bình luận');
await panel.press('#prompt', 'Enter');
for (let wait = 0; chats().length === before && wait < 300; wait++) await panel.waitForTimeout(100);
const sent = JSON.stringify(chats().at(-1)?.json.messages ?? []);

ok('comments loaded by scrolling the window to the end arrive', ['SCROLL-W1-1', 'SCROLL-W2-3', 'SCROLL-W3-5'].every((mark) => sent.includes(mark)), sent.slice(-500));
ok('comments loaded by scrolling a comment panel arrive', ['SCROLL-P1-1', 'SCROLL-P2-5'].every((mark) => sent.includes(mark)));
ok('the first comments still arrive', sent.includes('SCROLL-W0-1') && sent.includes('SCROLL-P0-5'));
ok('the read stops once the list stops growing', !sent.includes('SCROLL-W4') && !sent.includes('SCROLL-P3'));
ok('the article stays the article', sent.includes('Đoạn đề xuất số 29') && sent.indexOf('Đoạn đề xuất số 0') < sent.indexOf('Comments and replies'));
const scrollAfter = await page.evaluate(() => ({ window: window.scrollY, panel: document.querySelector('.comments-panel').scrollTop }));
ok('the window and the comment panel scroll back to where they were', Math.abs(scrollAfter.window - scrollBefore.window) <= 1 && Math.abs(scrollAfter.panel - scrollBefore.panel) <= 1, JSON.stringify({ scrollBefore, scrollAfter }));
ok('the page did not navigate', page.url() === pageUrl);

await context.close();
server.close();
