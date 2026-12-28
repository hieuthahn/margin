import { chromium, chromePath } from '../paths.mjs';
import { ok } from '../harness.mjs';
import { collectPageExtras } from '../../../src/page-extras.js';

const browser = await chromium.launch({ executablePath: chromePath, headless: true });
const page = await browser.newPage();
const collect = async (body) => {
  await page.setContent(`<!doctype html><title>Comments</title><body>${body}`);

  return page.evaluate(`(${collectPageExtras})()`);
};
const same = (label, actual, expected) => ok(label, JSON.stringify(actual) === JSON.stringify(expected), JSON.stringify(actual));

same('a nested reply stays inside its thread, in page order', (await collect(`
  <div class="comment">First comment by An<div class="comment">Reply to An by Binh</div></div>
  <div class="comment">Second comment by Chi</div>`)).comments, ['First comment by An\nReply to An by Binh', 'Second comment by Chi']);

same('groups of another name inside a comment do not repeat its text', (await collect(`
  <div class="comment">First comment by An<p class="reply-text">Reply number one here</p></div>
  <div class="comment">Second comment by Chi<p class="reply-text">Reply number two here</p></div>
  <p class="reply-text">Reply outside every comment</p>`)).comments, ['First comment by An\nReply number one here', 'Second comment by Chi\nReply number two here', 'Reply outside every comment']);

same('a repeated text appears once', (await collect(`
  <div class="comment">The same words twice</div><div class="comment">The same words twice</div><div class="comment">Other words, only once</div>`)).comments, ['The same words twice', 'Other words, only once']);

same('a lone comment block and short labels are not comments', (await collect(`
  <div class="comments">One wrapper with a long enough text</div><p class="review">4.1</p><p class="review">4.2</p>`)).comments, []);

same('a page without an article or comments gives no comments', (await collect('')).comments, []);

same('comments in a shadow root and in the page are both kept', (await collect(`
  <div class="comment" id="host">Light text of the host</div><div class="comment">Second comment by Chi</div>
  <script>document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = '<div class="comment">Shadow comment by Dung</div><slot></slot>';</script>`)).comments, ['Light text of the host', 'Shadow comment by Dung', 'Second comment by Chi']);

const countReads = async (total) => {
  await page.setContent(`<!doctype html><body>${Array.from({ length: total }, (_, i) => `<div class="comment">Comment number ${i} on this page</div>`).join('')}`);

  return page.evaluate(`(() => {
    const { contains } = Node.prototype;
    let calls = 0;
    Node.prototype.contains = function (other) { calls += 1; return contains.call(this, other); };
    const { comments } = (${collectPageExtras})();
    Node.prototype.contains = contains;
    return { calls, kept: comments.length };
  })()`);
};
const large = await countReads(400);
ok('grouping compares each comment with its ancestors, not with every other comment', large.calls <= 400, `${large.calls} contains calls`);
ok('a long thread still keeps the first 240 comments', large.kept === 240, String(large.kept));

await browser.close();
