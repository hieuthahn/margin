/**
 * @typedef {object} Site
 * @property {string} url - Page the browser shows.
 * @property {string} [warmUp] - Page to visit first, so the site serves the real page.
 * @property {string} [skill] - Slash name of a built-in skill that replaces the shot's own for this set.
 * @property {string} [ask] - Question to type when the shot runs no skill.
 * @property {string} headline - Benefit headline over the screenshot.
 * @property {string} subline - One line under the headline.
 * @property {Array<{ text: string, at: string }>} notes - Handwritten margin notes, each pointing at the first element in the answer that matches `at`.
 * @property {(page: import('playwright-core').Page) => Promise<void>} [tidy] - Clears popups the site shows to a new visitor.
 */

/**
 * @typedef {object} Shot
 * @property {string} name - File name without extension.
 * @property {string} [skill] - Slash name of the built-in skill to run.
 * @property {Site} en - The page and copy for the English set, from sites people use in the US.
 * @property {Site} vi - The page and copy for the Vietnamese set, from sites people use in Vietnam.
 */

/**
 * Close whatever matches each selector, ignoring the ones the site did not show.
 * @param {import('playwright-core').Page} page
 * @param {Array<string>} selectors
 */
async function dismiss (page, selectors) {
  for (const selector of selectors) {
    await page.locator(selector).first().click({ timeout: 2000 }).catch(() => {});
  }
}

/** @type {(page: import('playwright-core').Page) => Promise<void>} */
const tidyYouTube = async (page) => {
  await dismiss(page, ['button[aria-label^="Accept all"]', '.ytp-ad-skip-button-modern', '.ytp-skip-ad-button']);
  if (await page.locator('.ytp-error').isVisible()) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
  }
  await page.evaluate(() => document.querySelector('video')?.pause());
};

const video = 'https://www.youtube.com/watch?v=gg7WjuFs8F4';
const pullRequest = 'https://github.com/hieuthahn/margin/pull/121/files';

/** @type {Array<Shot>} */
export const shots = [
  {
    name: '1-youtube',
    skill: 'summary',
    en: { url: video, tidy: tidyYouTube, headline: 'Know what a video says before you watch it', subline: 'Margin reads the transcript and the comments', notes: [{ text: 'the main point comes first', at: 'h2, h3' }, { text: 'names and numbers kept exact', at: 'h2 ~ p, h3 ~ p, li' }] },
    vi: { url: video, tidy: tidyYouTube, headline: 'Biết video nói gì trước khi bấm xem', subline: 'Margin đọc phụ đề và bình luận của video', notes: [{ text: 'ý chính nằm ngay đầu', at: 'h2, h3' }, { text: 'tên và số liệu giữ nguyên', at: 'h2 ~ p, h3 ~ p, li' }] },
  },
  {
    name: '2-github',
    skill: 'review',
    en: { url: pullRequest, headline: 'A code review beside the diff', subline: 'The verdict, what to fix before merge and which tests are missing', notes: [{ text: 'verdict first, in one line', at: 'p' }, { text: 'the risky path, drawn out', at: 'svg, pre, table' }] },
    vi: { url: pullRequest, headline: 'Review code ngay cạnh diff', subline: 'Kết luận, chỗ cần sửa trước khi merge và test còn thiếu', notes: [{ text: 'kết luận ngay dòng đầu', at: 'p' }, { text: 'luồng dễ lỗi, vẽ hẳn ra', at: 'svg, pre, table' }] },
  },
  {
    name: '3-shopping',
    en: {
      url: 'https://www.amazon.com/s?k=noise+cancelling+headphones',
      warmUp: 'https://www.amazon.com/',
      ask: 'Compare the top 4 results by rating, battery life and noise cancelling. Which is the best pick, and who should choose each one?',
      headline: 'Ask the results page which one to buy',
      subline: 'Margin compares what the page lists and says what it cannot see',
      notes: [{ text: 'a pick, with the reason', at: 'p' }, { text: 'side by side, from the page', at: 'table' }],
      tidy: (page) => dismiss(page, ['input[data-action-type="DISMISS"]', 'span.a-button:has-text("Dismiss") input', '#nav-flyout-ya-signin + * button']),
    },
    vi: {
      url: 'https://tiki.vn/search?q=tai+nghe+ch%E1%BB%91ng+%E1%BB%93n',
      ask: 'So sánh 4 sản phẩm đầu theo giá, đánh giá và kiểu tai nghe. Nên chọn cái nào, và mỗi cái hợp với ai?',
      headline: 'Hỏi thẳng trang kết quả nên mua cái nào',
      subline: 'Margin so sánh những gì trang liệt kê và nói rõ chỗ trang không cho biết',
      notes: [{ text: 'chọn một, kèm lý do', at: 'p' }, { text: 'so sánh từ chính trang này', at: 'table' }],
    },
  },
  {
    name: '4-article',
    skill: 'factcheck',
    en: { url: 'https://en.wikipedia.org/wiki/Four-day_week', headline: 'See which claims in an article hold up', subline: 'Each claim with its source and a rating', notes: [{ text: 'a verdict on the whole piece', at: 'p' }, { text: 'each claim rated', at: 'table' }] },
    vi: { url: 'https://vnexpress.net/gau-nuoc-co-the-song-1-000-nam-tren-sao-hoa-5152326.html', skill: 'summary', tidy: (page) => page.evaluate(() => { const title = document.querySelector('h1.title-detail, h1'); window.scrollTo(0, window.scrollY + title.getBoundingClientRect().top - 96); }), headline: 'Đọc ý chính bài báo không cần lướt hết', subline: 'Margin tóm tắt bài bạn đang mở', notes: [{ text: 'ý chính nằm ngay đầu', at: 'h2, h3' }, { text: 'số liệu giữ nguyên như bài', at: 'h2 ~ p, h3 ~ p, li' }] },
  },
];
