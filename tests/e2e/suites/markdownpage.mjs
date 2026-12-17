import { setup, ok, panelUrl } from '../harness.mjs';

/**
 * Open a fixture page in a fresh browser with the panel, send a prompt and return the request body.
 * @param {string} path
 * @returns {Promise<{ sent: string }>}
 */
async function ask (path) {
  const { context, sw, page, server, port, chats } = await setup();
  await page.goto(`http://127.0.0.1:${port}${path}`);
  await page.waitForTimeout(300);
  await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
  const panel = await (await page.waitForSelector('#crest')).contentFrame();
  await panel.waitForSelector('.preset');
  const before = chats().length;
  await panel.fill('#prompt', 'Tóm tắt trang');
  await panel.press('#prompt', 'Enter');
  for (let wait = 0; chats().length === before && wait < 150; wait++) await panel.waitForTimeout(100);

  const sent = chats().length > before ? JSON.stringify(chats().at(-1).json.messages) : '';
  await context.close();
  server.close();

  return { sent };
}

const article = (await ask('/md-article')).sent;
ok('headings keep their Markdown level', article.includes('\\n## Cài đặt MD-HEAD-ALPHA\\n'), article.slice(0, 300));
ok('a code block arrives fenced with its language', article.includes('```bash\\nnpm i margin-MD-CODE\\necho done\\n```'), article.slice(article.indexOf('MD-INLINE'), article.indexOf('MD-INLINE') + 200));
ok('inline code keeps its backticks', article.includes('`MD-INLINE`'));
ok('list items and nested numbered items keep their markers', article.includes('- Bước MD-LIST-ONE\\n  1. MD-SUB-ONE\\n  2. MD-SUB-TWO\\n- Bước MD-LIST-TWO'));
ok('a child list under a numbered step stays inside the step', article.includes('1. Bước MD-STEP-ONE\\n   - MD-STEP-CHILD\\n2. Bước MD-STEP-TWO'));
ok('a code block inside a list item keeps its blank line', article.includes('MD-LIST-CODE-A\\n\\n   MD-LIST-CODE-B') || article.includes('MD-LIST-CODE-A\\n\\nMD-LIST-CODE-B'), article.slice(article.indexOf('MD-STEP-TWO'), article.indexOf('MD-STEP-TWO') + 120));
ok('a table without header cells still gets a header separator', article.includes('| MD-CELL-A | MD-CELL-B |\\n| --- | --- |\\n| MD-CELL-C | MD-CELL-D |'));
ok('a quote keeps its marker', article.includes('> MD-QUOTE'));
ok('link text arrives without its address', article.includes('tài liệu MD-LINK-TEXT') && !article.includes('md-link-target'));
ok('paragraphs stay separate', article.includes('mô hình ngôn ngữ.\\n\\nĐoạn giới thiệu số 1'));

const feed = (await ask('/md-feed')).sent;
ok('a feed page falls back to the whole visible page when Readability keeps one teaser', feed.includes('FEED-ITEM-0') && feed.includes('FEED-ITEM-29'), feed.slice(0, 400));
ok('the lead story still arrives on the feed page', feed.includes('FEED-LEAD'));
ok('hidden teasers stay out of the whole-page fallback', !feed.includes('HIDDEN-TEASER'));
ok('navigation stays out of the whole-page fallback', !feed.includes('NAV-NOISE'));

const shop = (await ask('/md-shop')).sent;
ok('a product grid falls back to the whole page when Readability keeps only the shopping notes', shop.includes('SHOP-PRICE-0') && shop.includes('SHOP-PRICE-39'), shop.slice(0, 400));
ok('ratings and review counts shown only through an aria-label still arrive', shop.includes('SHOP-STARS-7') && shop.includes('SHOP-COUNT-7'), shop.slice(shop.indexOf('SHOP-ITEM-7'), shop.indexOf('SHOP-ITEM-7') + 300));
ok('an aria-hidden copy of a label is not sent twice', !shop.includes('(107)'));
ok('two restored labels with no space between them stay separate words', !/saoSHOP-COUNT/.test(shop) && /sao\b/.test(shop));

const story = (await ask('/md-comments')).sent;
ok('an article of short div paragraphs keeps its Readability text with comments', story.includes('STORY-PART-0') && story.includes('STORY-PART-39'), story.slice(0, 300));
ok('each comment under an article is sent once', story.split('COMMENT-42:').length - 1 === 1, String(story.split('COMMENT-42:').length - 1));
ok('related links beside an article stay out', !story.includes('RELATED-LINK-7'));

const empty = (await ask('/md-empty')).sent;
ok('an empty page still sends the prompt', empty.includes('Tóm tắt trang'));
