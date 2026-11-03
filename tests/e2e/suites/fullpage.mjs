import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup();
await page.goto(`http://127.0.0.1:${port}/fullpage`);
await page.waitForFunction(() => document.querySelector('iframe')?.contentDocument === null || true);
await page.waitForTimeout(500);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');

const before = chats().length;
await panel.fill('#prompt', 'Phân loại bình luận');
await panel.press('#prompt', 'Enter');
for (let wait = 0; chats().length === before && wait < 150; wait++) await panel.waitForTimeout(100);
const sent = JSON.stringify(chats().at(-1)?.json.messages ?? []);

ok('the main article still arrives', sent.includes('Mô tả yêu cầu số 7'), sent.slice(0, 300));
ok('paragraphs of the article stay on their own lines', sent.includes('phòng ban.\\n\\nMô tả yêu cầu số 1'));
ok('top-level comments arrive as their own list', sent.includes('Comments and replies') && sent.includes('COMMENT-ONE') && sent.includes('COMMENT-TWO'));
ok('a nested reply arrives once, inside its parent', sent.includes('REPLY-ONE') && sent.split('REPLY-ONE').length === 2);
ok('comments inside a cross-origin iframe arrive', sent.includes('FRAME-COMMENT-A') && sent.includes('FRAME-COMMENT-B'));
ok('text inside an open shadow root arrives', sent.includes('SHADOW-ALPHA'));
ok('tables keep their rows and cells', sent.includes('| TBL-ALPHA | Đang làm |'));
ok('page images are listed with alt text', sent.includes('Sơ đồ IMG-ALPHA (128×128)'));
ok('linked files are listed with their address', sent.includes('Đặc tả FILE-ALPHA [pdf]') && sent.includes('/files/spec-FILE-ALPHA.pdf'));
ok('the Margin sidebar itself is not read as page content', !sent.includes('Phân loại bình luận</'));

await context.close();
server.close();
