import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup();
const pageUrl = `http://127.0.0.1:${port}/truncated`;
await page.goto(pageUrl);
await page.waitForTimeout(300);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');

const before = chats().length;
await panel.fill('#prompt', 'Tóm tắt thông báo');
await panel.press('#prompt', 'Enter');
for (let wait = 0; chats().length === before && wait < 200; wait++) await panel.waitForTimeout(100);
const sent = JSON.stringify(chats().at(-1)?.json.messages ?? []);
const pageStart = sent.indexOf('<page_content');
const sectionOffset = sent.slice(pageStart).search(/\\n## (Comments and replies|Tables|Content inside web components|Other frames|Images on the page|Linked files)/);
const main = sent.slice(pageStart, sectionOffset === -1 ? sent.length : pageStart + sectionOffset);

ok('a truncated article paragraph behind "Xem thêm" arrives in full in the main text', main.includes('BODY-FULL-ALPHA'), sent.slice(0, 400));
ok('a post behind a "See more" role=button arrives in full', sent.includes('BODY-FULL-BETA'));
ok('the rest of the article still arrives', sent.includes('Mục hướng dẫn số 5'));
ok('a related-posts button, a navigating link and a footer button stay unclicked', await page.textContent('#decoys') === '0', await page.textContent('#decoys'));
ok('the page did not navigate', page.url() === pageUrl);

await context.close();
server.close();
