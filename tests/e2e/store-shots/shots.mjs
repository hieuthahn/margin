/**
 * @typedef {object} Site
 * @property {string} url - Page the browser shows.
 * @property {string} [warmUp] - Page to visit first, so the site serves the real page.
 * @property {string} [skill] - Slash name of a built-in skill that replaces the shot's own for this set.
 * @property {string} [ask] - Message to send; without one the shot sends its skill's slash name alone.
 * @property {string} headline - Benefit headline over the screenshot.
 * @property {string} subline - One line under the headline.
 * @property {Array<{ text: string, at: string }>} notes - Handwritten margin notes, each pointing at the first element in the answer that matches `at`.
 * @property {(page: import('playwright-core').Page) => Promise<void>} [tidy] - Clears popups the site shows to a new visitor, or selects what the question is about.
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
  await page.evaluate(() => {
    const player = document.querySelector('video');
    player?.pause();
    if (player) {
      player.currentTime = 222;
    }
  });
};

/**
 * Select the first two neighbouring product cards with a price, so the question can say "these two".
 * @param {import('playwright-core').Page} page
 */
async function selectTwoProducts (page) {
  const picked = await page.evaluate(() => {
    const shopee = location.host.includes('shopee');
    const cards = shopee ? [...document.querySelectorAll('li.shopee-search-item-result__item')] : [...document.querySelectorAll('[data-component-type="s-search-result"]')];
    const priced = (card) => card && (shopee ? /₫/.test(card.innerText) : Boolean(card.querySelector('.a-price .a-offscreen'))) && !/Sponsored|Tài trợ/.test(card.innerText.slice(0, 40));
    const first = cards.findIndex((card, index) => priced(card) && priced(cards[index + 1]));
    if (first < 0) {
      return false;
    }
    const range = new Range();
    range.setStartBefore(cards[first]);
    range.setEndAfter(cards[first + 1]);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    cards[first].scrollIntoView({ block: 'center' });

    return true;
  });
  if (!picked) {
    throw new Error('no two priced products side by side');
  }
}

const video = 'https://www.youtube.com/watch?v=rng_yUSwrgU';
const minutes = 'https://lists.w3.org/Archives/Public/public-aivs/2026Jun/0004.html';
const poll = 'https://lists.w3.org/Archives/Public/public-aivs/2026Jun/0006.html';
const pullRequest = 'https://github.com/microsoft/vscode/pull/323002/files';

/** @type {Array<Shot>} */
export const shots = [
  {
    name: '1-youtube',
    skill: 'summary',
    en: { url: video, tidy: tidyYouTube, ask: '/summary I take family pictures and short videos. Is the Pro worth the extra cost? Include timestamps I can check.', headline: 'Know what a video says before you watch it', subline: 'Margin reads the transcript and answers what you asked', notes: [{ text: 'the verdict, up front', at: 'h2 ~ p' }] },
    vi: { url: video, tidy: tidyYouTube, ask: '/summary Tôi hay chụp ảnh gia đình và quay video ngắn. Theo video, có đáng mua bản Pro không? Cho tôi các mốc để xem lại.', headline: 'Biết video nói gì trước khi bấm xem', subline: 'Margin đọc phụ đề và trả lời đúng điều bạn hỏi', notes: [{ text: 'kết luận nói thẳng', at: 'h2 ~ p' }] },
  },
  {
    name: '2-shopping',
    en: {
      url: 'https://www.amazon.com/s?k=wireless+earbuds',
      warmUp: 'https://www.amazon.com/',
      ask: "I'm stuck between these two. Compare price, rating, reviews and the real trade-offs. I've got about $30, which one should I get?",
      headline: 'Ask the results page which one to buy',
      subline: 'Margin compares the two you picked, from what the page lists',
      notes: [{ text: 'a pick, with the reason', at: 'p' }, { text: 'side by side, from the page', at: 'table' }],
      tidy: async (page) => {
        await dismiss(page, ['input[data-action-type="DISMISS"]', 'span.a-button:has-text("Dismiss") input', '#nav-flyout-ya-signin + * button']);
        await selectTwoProducts(page);
      },
    },
    vi: {
      url: 'https://shopee.vn/search?keyword=tai%20nghe%20bluetooth',
      ask: 'Mình đang phân vân giữa hai mẫu tai nghe này. So sánh giúp mình giá, đánh giá, lượt bán và điểm mạnh yếu của từng mẫu. Với ngân sách khoảng 200.000 ₫ thì nên chọn mẫu nào?',
      headline: 'Hỏi thẳng trang kết quả nên mua cái nào',
      subline: 'Margin so sánh hai mẫu bạn chọn từ chính thông tin trên trang',
      notes: [{ text: 'so từ chính trang này', at: 'table' }, { text: 'điểm mạnh, điểm yếu từng mẫu', at: 'ul' }],
      tidy: selectTwoProducts,
    },
  },
  {
    name: '3-meeting',
    skill: 'meeting',
    en: { url: minutes, ask: '/meeting I missed this meeting. Is the new time final? Who owns the poll and when are replies due?', headline: 'Catch up on a meeting you missed', subline: 'Decisions, owners and due dates, read from the minutes', notes: [{ text: 'what was decided, first', at: 'p' }, { text: 'every task with an owner and a date', at: 'table' }] },
    vi: { url: minutes, ask: '/meeting Mình lỡ cuộc họp này. Đã chốt giờ họp mới chưa? Ai phụ trách lấy ý kiến và hạn trả lời là ngày nào?', headline: 'Lỡ họp vẫn biết việc của mình', subline: 'Quyết định, người phụ trách và hạn chót, đọc từ biên bản', notes: [{ text: 'kết luận nằm ngay đầu', at: 'p' }, { text: 'mỗi việc có người và hạn', at: 'table' }] },
  },
  {
    name: '4-reply',
    skill: 'reply',
    en: { url: poll, ask: '/reply I missed the June 19 poll deadline. Draft a short reply supporting rotating slots and ask if a time has been chosen.', headline: 'Draft the reply right under the email', subline: 'A short answer in your words, with what is left to fill in', notes: [{ text: 'ready to paste', at: 'pre' }, { text: 'what to check before sending', at: 'h2 ~ ul' }] },
    vi: { url: poll, ask: '/reply Mình lỡ hạn khảo sát 19/6. Viết thư trả lời ngắn bằng tiếng Anh, ủng hộ luân phiên hai khung giờ và hỏi nhóm đã chốt giờ chưa.', headline: 'Soạn thư trả lời ngay dưới email', subline: 'Thư ngắn đúng ý bạn, kèm chỗ còn cần điền', notes: [{ text: 'chép là gửi được', at: 'pre' }, { text: 'cần xem lại trước khi gửi', at: 'h2 ~ ul' }] },
  },
  {
    name: '5-github',
    skill: 'review',
    en: { url: pullRequest, ask: '/review How could one paste create duplicate files in VS Code? Review the diff, flag remaining risks and give me concrete test cases.', headline: 'A code review beside the diff', subline: 'The verdict, what to fix before merge and which tests are missing', notes: [{ text: 'verdict first, in one line', at: 'p' }, { text: 'the exact file and path at risk', at: 'ol, ul' }] },
    vi: { url: pullRequest, ask: '/review Đọc diff này. Lỗi dán trùng xảy ra thế nào? Bản sửa còn rủi ro gì? Nêu cách kiểm thử cụ thể trên VS Code.', headline: 'Review code ngay cạnh diff', subline: 'Kết luận, chỗ cần sửa trước khi merge và test còn thiếu', notes: [{ text: 'kết luận ngay dòng đầu', at: 'p' }, { text: 'rủi ro chỉ rõ tới từng file', at: 'ol, ul' }] },
  },
];
