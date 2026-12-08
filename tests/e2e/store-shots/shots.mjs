/**
 * @typedef {object} Shot
 * @property {string} name - File name without extension.
 * @property {string} url - Page the browser shows.
 * @property {string} [warmUp] - Page to visit first, so the site serves the real page.
 * @property {string} [skill] - Slash name of the built-in skill to run.
 * @property {{ en: string, vi: string }} [ask] - Question to type instead of a skill.
 * @property {{ en: string, vi: string }} headline - Benefit headline over the screenshot.
 * @property {{ en: string, vi: string }} subline - One line under the headline.
 * @property {(page: import('playwright-core').Page) => Promise<void>} [tidy] - Clears popups the site shows to a new visitor.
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

/** @type {Array<Shot>} */
export const shots = [
  {
    name: '1-youtube',
    url: 'https://www.youtube.com/watch?v=gg7WjuFs8F4',
    skill: 'summary',
    headline: { en: 'Get the point of any video in seconds', vi: 'Nắm ý chính video trong vài giây' },
    subline: { en: 'Margin reads the transcript and comments, so you skip the scrubbing.', vi: 'Margin đọc phụ đề và bình luận, bạn khỏi tua đi tua lại.' },
    tidy: async (page) => {
      await dismiss(page, ['button[aria-label^="Accept all"]', '.ytp-ad-skip-button-modern', '.ytp-skip-ad-button']);
      if (await page.locator('.ytp-error').isVisible()) {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(5000);
      }
      await page.evaluate(() => document.querySelector('video')?.pause());
    },
  },
  {
    name: '2-github',
    url: 'https://github.com/hieuthahn/margin/pull/121/files',
    skill: 'review',
    headline: { en: 'Review a pull request in one read', vi: 'Review PR chỉ trong một lần đọc' },
    subline: { en: 'See what changed, what could break, and what to test.', vi: 'Biết ngay thay đổi gì, chỗ nào dễ vỡ, cần test gì.' },
  },
  {
    name: '3-amazon',
    url: 'https://www.amazon.com/s?k=noise+cancelling+headphones',
    warmUp: 'https://www.amazon.com/',
    ask: {
      en: 'Compare the top 4 results by rating, battery life and noise cancelling. Which is the best pick, and who should choose each one?',
      vi: 'So sánh 4 sản phẩm đầu theo đánh giá, thời lượng pin và khả năng chống ồn. Nên chọn cái nào, và mỗi cái hợp với ai?',
    },
    headline: { en: 'Compare products without juggling tabs', vi: 'So sánh sản phẩm, khỏi mở chục tab' },
    subline: { en: 'Ask about the page in your own words and get a straight answer.', vi: 'Hỏi bằng lời của bạn, nhận câu trả lời thẳng vào việc.' },
    tidy: (page) => dismiss(page, ['input[data-action-type="DISMISS"]', 'span.a-button:has-text("Dismiss") input', '#nav-flyout-ya-signin + * button']),
  },
  {
    name: '4-article',
    url: 'https://en.wikipedia.org/wiki/Four-day_week',
    skill: 'factcheck',
    headline: { en: 'Check a long read before you trust it', vi: 'Kiểm chứng bài dài trước khi tin' },
    subline: { en: 'Key claims, the evidence behind them, and what is still open.', vi: 'Các nhận định chính, bằng chứng đi kèm và điểm còn bỏ ngỏ.' },
  },
];
