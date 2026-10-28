/**
 * Click the controls that reveal hidden comments and replies, within a click and time budget, then restore the scroll. Runs in the page.
 * Only controls that name comments or replies, or say "more" inside a comment region, qualify; forms, links that navigate and popups never do.
 * @returns {Promise<{ clicked: number, rounds: number, stopped: 'quiet' | 'budget' | 'navigated' }>}
 */
export async function expandHiddenComments () {
  const MAX_ROUNDS = 6;
  const MAX_CLICKS = 40;
  const MAX_PER_ROUND = 20;
  const TIME_BUDGET_MS = 3500;
  const NAMES_COMMENTS = /bình\s*luận|phản\s*hồi|trả\s*lời|thảo\s*luận|comments?\b|repl(?:y|ies)\b|discussion/i;
  const EXPAND_VERB = /xem|hiển\s*thị|hiện|tải|mở|show|see|view|load|read|more|thêm|all|tất\s*cả/i;
  const GENERIC_MORE = /(?:xem|hiển\s*thị|hiện|tải|show|see|read|load|view)\s+(?:thêm|more)|^\W*(?:thêm|more)\W*$/i;
  const LOADER = /thêm|more/i;
  const REFUSED = /ẩn|thu\s*gọn|ít\s*hơn|\bhide\b|collapse|\bless\b|viết|gửi|đăng|^\W*thêm\s+bình\s*luận|write|post|add|send|leave/i;
  const REGION_WORD = /comment|reply|replies|review|discussion|bình[\s-]?luận|trả[\s-]?lời|đánh[\s-]?giá/i;

  const startUrl = location.href;
  const startedAt = performance.now();
  const { scrollX, scrollY } = window;
  const clickedOnce = new WeakSet();

  const inCommentRegion = (element) => {
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      const words = [node.id, node.getAttribute('class'), node.getAttribute('data-testid'), node.getAttribute('aria-label'), node.tagName].join(' ');
      if (REGION_WORD.test(words)) {
        return true;
      }
    }

    return false;
  };
  const isPlainControl = (element) => {
    if (element.tagName === 'A') {
      const href = element.getAttribute('href');

      return href === null || href === '' || href === '#' || /^javascript:/i.test(href);
    }

    return element.tagName === 'BUTTON' || element.getAttribute('role') === 'button';
  };
  const qualifies = (element) => {
    const text = (element.innerText || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 60 || REFUSED.test(text) || !isPlainControl(element)) {
      return false;
    }
    if (element.closest('form') || element.getAttribute('type') === 'submit' || element.hasAttribute('aria-haspopup') || element.getAttribute('aria-expanded') === 'true' || element.disabled || element.getAttribute('aria-disabled') === 'true') {
      return false;
    }
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      return false;
    }
    if (clickedOnce.has(element) && !LOADER.test(text)) {
      return false;
    }
    const namesComments = NAMES_COMMENTS.test(text) && (EXPAND_VERB.test(text) || /\d/.test(text));

    return namesComments || (GENERIC_MORE.test(text) && inCommentRegion(element));
  };
  const settle = () => new Promise((resolve) => {
    let quiet = setTimeout(done, 150);
    const ceiling = setTimeout(done, 600);
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, 150);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    function done () {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(ceiling);
      resolve();
    }
  });

  let clicked = 0;
  let rounds = 0;
  let stopped = 'quiet';
  while (true) {
    if (rounds >= MAX_ROUNDS || clicked >= MAX_CLICKS || performance.now() - startedAt > TIME_BUDGET_MS) {
      stopped = 'budget';
      break;
    }
    const candidates = [...document.querySelectorAll('button, [role="button"], a')].filter(qualifies).slice(0, Math.min(MAX_PER_ROUND, MAX_CLICKS - clicked));
    if (candidates.length === 0) {
      break;
    }
    rounds += 1;
    for (const control of candidates) {
      clickedOnce.add(control);
      control.click();
      clicked += 1;
    }
    await settle();
    if (location.href !== startUrl) {
      stopped = 'navigated';
      break;
    }
  }
  window.scrollTo(scrollX, scrollY);

  return { clicked, rounds, stopped };
}
