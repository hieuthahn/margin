/**
 * Click the controls that reveal hidden comments and scroll comment regions to their end until they stop growing, then restore every scroll. Runs in the page.
 * Only controls that name comments or replies, or say "more" inside a comment region, qualify; forms, links that navigate and popups never do.
 * @returns {Promise<{ clicked: number, rounds: number, stopped: 'quiet' | 'budget' | 'navigated' }>}
 */
export async function expandHiddenComments () {
  const MAX_ROUNDS = 8;
  const MAX_CLICKS = 40;
  const MAX_PER_ROUND = 20;
  const TIME_BUDGET_MS = 6000;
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
  const scrolledBoxes = new Map();
  const CONTROL_TAGS = /^(BUTTON|A|INPUT|TEXTAREA|SELECT|LABEL|FORM|SCRIPT|STYLE|SVG|PATH|IMG|TIME|SPAN|B|I|STRONG|EM)$/;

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
  const isRegion = (element) => !CONTROL_TAGS.test(element.tagName) && REGION_WORD.test([element.id, element.getAttribute('class'), element.getAttribute('data-testid'), element.getAttribute('aria-label'), element.tagName].join(' '));
  const commentNodes = () => [...document.body.querySelectorAll('*')].filter(isRegion);
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const isScrollable = (element) => element.scrollHeight > element.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(element).overflowY);
  const scrollRegionsToEnd = async (nodes) => {
    const regions = nodes.filter((node) => !nodes.some((other) => other !== node && other.contains(node)));
    for (const region of regions) {
      const last = [...nodes].reverse().find((node) => region.contains(node)) ?? region;
      for (let box = last; box && box !== document.body && region.contains(box); box = box.parentElement) {
        if (isScrollable(box)) {
          if (!scrolledBoxes.has(box)) {
            scrolledBoxes.set(box, box.scrollTop);
          }
          box.scrollTop = box.scrollHeight;
        }
      }
      window.scrollBy(0, region.getBoundingClientRect().bottom - window.innerHeight + 200);
      await nextFrame();
    }
  };
  const settle = (quietMs, ceilingMs) => new Promise((resolve) => {
    let quiet = setTimeout(done, quietMs);
    const ceiling = setTimeout(done, ceilingMs);
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, quietMs);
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
  let known = commentNodes().length;
  while (true) {
    if (rounds >= MAX_ROUNDS || clicked >= MAX_CLICKS || performance.now() - startedAt > TIME_BUDGET_MS) {
      stopped = 'budget';
      break;
    }
    const candidates = [...document.querySelectorAll('button, [role="button"], a')].filter(qualifies).slice(0, Math.min(MAX_PER_ROUND, MAX_CLICKS - clicked));
    const nodes = commentNodes();
    if (candidates.length === 0 && nodes.length === 0) {
      break;
    }
    rounds += 1;
    for (const control of candidates) {
      clickedOnce.add(control);
      control.click();
      clicked += 1;
    }
    await scrollRegionsToEnd(nodes);
    await settle(candidates.length ? 150 : 500, 1500);
    if (location.href !== startUrl) {
      stopped = 'navigated';
      break;
    }
    const count = commentNodes().length;
    if (candidates.length === 0 && count <= known) {
      break;
    }
    known = count;
  }
  for (const [box, top] of scrolledBoxes) {
    box.scrollTop = top;
  }
  window.scrollTo(scrollX, scrollY);

  return { clicked, rounds, stopped };
}

/**
 * Click the "Xem thêm" / "See more" controls that reveal truncated text inside the main content, once each. Runs in the page.
 * Only a control whose whole label is the expander, inside article, main or a role=article post, qualifies; links that navigate and forms never do.
 * @returns {Promise<number>} how many controls it clicked
 */
export async function expandTruncatedText () {
  const MAX_CLICKS = 30;
  const EXPANDER = /^[\s.…]*(?:xem\s+thêm|đọc\s+tiếp|đọc\s+thêm|hiển\s+thị\s+thêm|see\s+more|read\s+more|show\s+more|more)[\s.…]*$/i;
  const MAIN = 'article, main, [role="main"], [role="article"]';
  const startUrl = location.href;
  const { scrollX, scrollY } = window;

  const qualifies = (element) => {
    const text = (element.innerText || element.getAttribute('aria-label') || '').trim();
    if (!EXPANDER.test(text) || !element.closest(MAIN) || element.closest('form')) {
      return false;
    }
    if (element.tagName === 'A') {
      const href = element.getAttribute('href');
      if (!(href === null || href === '' || href === '#' || /^javascript:/i.test(href))) {
        return false;
      }
    } else if (element.tagName !== 'BUTTON' && element.getAttribute('role') !== 'button') {
      return false;
    }
    if (element.getAttribute('type') === 'submit' || element.hasAttribute('aria-haspopup') || element.getAttribute('aria-expanded') === 'true' || element.disabled) {
      return false;
    }
    const box = element.getBoundingClientRect();

    return box.width > 0 && box.height > 0;
  };

  const controls = [...document.querySelectorAll('button, [role="button"], a')].filter(qualifies).slice(0, MAX_CLICKS);
  for (const control of controls) {
    control.click();
  }
  if (controls.length) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (location.href === startUrl) {
    window.scrollTo(scrollX, scrollY);
  }

  return controls.length;
}
