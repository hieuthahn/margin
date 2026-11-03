import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup();
await page.goto(`http://127.0.0.1:${port}/shadow-page`);
await page.waitForTimeout(300);
const scrollBefore = await page.evaluate(() => scrollY);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');
const before = chats().length;
await panel.fill('#prompt', 'Tóm tắt tài liệu');
await panel.press('#prompt', 'Enter');
for (let wait = 0; chats().length === before && wait < 150; wait++) await panel.waitForTimeout(100);
const sent = JSON.stringify(chats().at(-1)?.json.messages ?? []);
const pageStart = sent.indexOf('<page_content kind');
const sectionOffset = sent.slice(pageStart).search(/\\n## (Comments and replies|Tables|Content inside web components|Other frames|Images on the page|Linked files)/);
const main = sent.slice(pageStart, sectionOffset === -1 ? sent.length : pageStart + sectionOffset);
const count = (needle) => sent.split(needle).length - 1;

ok('code inside a closed shadow root arrives fenced in the main text', main.includes('```js\\nCLOSED-CODE-ALPHA(options)\\n```'), main.slice(0, 600));
ok('the shadow code sits before the paragraph that follows it', main.indexOf('CLOSED-CODE-ALPHA') < main.indexOf('SHADOW-AFTER') && main.indexOf('CLOSED-CODE-ALPHA') > -1);
ok('slotted light content arrives in its slot', main.includes('SLOT-TITLE-ALPHA') && main.includes('CARD-BODY'));
ok('light children no slot shows stay out', !sent.includes('UNSLOTTED-NOISE'));
ok('shadow content already in the main text is not repeated in the web component section', count('CLOSED-CODE-ALPHA') === 1 && count('CARD-BODY') === 1, `${count('CLOSED-CODE-ALPHA')} ${count('CARD-BODY')}`);
ok('Margin\'s own closed overlay is not read as page content', !sent.includes('MARGIN-OWN-UI'));
ok('a lazy image lists its data-src address', sent.includes('Ảnh IMG-LAZY') && sent.includes('/img/lazy-IMG-LAZY.png'));
ok('an image with only data-srcset lists its first address', sent.includes('/img/set-IMG-SET.png'));
ok('a native lazy image below the fold is listed before it loads', sent.includes('/img/native-IMG-NATIVE.png'));
ok('a shadow block whose opening repeats the article still sends its own tail', sent.includes('SHADOW-TAIL-ALPHA'));
ok('a lazy image behind a 1x1 gif placeholder lists its data-src address', sent.includes('/img/photo-IMG-PLACE.png') && !sent.includes('/tiny.gif'));
ok('a native lazy image with only its width declared is listed', sent.includes('/img/one-IMG-ONEDIM.png'));
ok('reading the page does not scroll it', await page.evaluate(() => scrollY) === scrollBefore);

await context.close();
server.close();
