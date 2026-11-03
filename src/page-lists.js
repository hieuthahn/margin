/**
 * Scroll each virtualized list from its top to its end, keep every row it draws on the way, then restore every scroll. Runs in the page.
 * A list counts as virtualized when its positioned rows sit in a box far taller than they fill, as react-window and TanStack Virtual draw them.
 * Steps and time are capped, after Crawl4AI's virtual scroll, because a feed can keep growing.
 * Each step waits for the list to redraw, because some lists debounce their redraw until scrolling stops.
 * @returns {Promise<Array<{ rows: Array<string>, complete: boolean }>>}
 */
export async function collectVirtualLists () {
  const MAX_LISTS = 3;
  const MAX_STEPS = 60;
  const MAX_CHARS = 200000;
  const deadline = performance.now() + 6000;
  const QUIET_MS = 80;
  const REDRAW_MS = 700;
  const ROW_SELECTOR = '[data-index], [aria-rowindex], [data-item-index], [style*="translate"], [style*="absolute"]';
  const INDEX_ATTRIBUTES = ['data-index', 'aria-rowindex', 'data-item-index'];

  const keyOf = (row) => {
    for (const name of INDEX_ATTRIBUTES) {
      const value = row.getAttribute(name);
      if (value !== null && value.trim() !== '' && Number.isFinite(Number(value))) {
        return Number(value);
      }
    }
    const top = row.style.position === 'absolute' && row.style.top.endsWith('px') ? Number.parseFloat(row.style.top) : null;
    const shift = row.style.transform.match(/translateY\(\s*(-?[\d.]+)px|translate(?:3d)?\(\s*-?[\d.]+px\s*,\s*(-?[\d.]+)px/);
    if (top === null && !shift) {
      return null;
    }

    return (top ?? 0) + (shift ? Number(shift[1] ?? shift[2]) : 0);
  };
  const isScroller = (element) => element.scrollHeight > element.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(element).overflowY);
  const scrollerOf = (element) => {
    for (let node = element; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      if (isScroller(node)) {
        return node;
      }
    }

    return null;
  };

  const groups = new Map();
  for (const row of document.body.querySelectorAll(ROW_SELECTOR)) {
    if (row.parentElement && keyOf(row) !== null) {
      groups.set(row.parentElement, [...groups.get(row.parentElement) ?? [], row]);
    }
  }
  const lists = [...groups]
    .filter(([parent, rows]) => rows.length >= 3 && parent.scrollHeight > 1.5 * rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0) + 100)
    .sort(([left], [right]) => right.scrollHeight - left.scrollHeight)
    .slice(0, MAX_LISTS)
    .map(([parent]) => parent);
  if (!lists.length) {
    return [];
  }

  const { scrollX, scrollY } = window;
  const savedTops = new Map();
  const scrollAndSettle = (target, position, scroll) => new Promise((resolve) => {
    let quiet = 0;
    const finish = () => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(cap);
      resolve();
    };
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(finish, QUIET_MS);
    });
    observer.observe(target, { childList: true, subtree: true, characterData: true });
    const cap = setTimeout(finish, REDRAW_MS);
    const before = position();
    scroll();
    if (position() === before) {
      finish();
    }
  });
  let chars = 0;
  const found = [];

  for (const [index, parent] of lists.entries()) {
    const listDeadline = performance.now() + (deadline - performance.now()) / (lists.length - index);
    const scroller = scrollerOf(parent);
    if (scroller && !savedTops.has(scroller)) {
      savedTops.set(scroller, scroller.scrollTop);
    }
    const position = () => (scroller ? scroller.scrollTop : window.scrollY);
    const viewTop = () => (scroller ? scroller.getBoundingClientRect().top : 0);
    const viewHeight = () => (scroller ? scroller.clientHeight : window.innerHeight);
    const scrollTo = (top) => (scroller ?? window).scrollTo({ top, behavior: 'instant' });
    const rows = new Map();
    const collect = () => {
      for (const row of parent.children) {
        const key = keyOf(row);
        const text = key === null ? '' : row.innerText.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
        if (text && text.length > (rows.get(key)?.length ?? 0)) {
          chars += text.length - (rows.get(key)?.length ?? 0);
          rows.set(key, text);
        }
      }
    };

    await scrollAndSettle(parent, position, () => scrollTo(scroller === parent ? 0 : position() + parent.getBoundingClientRect().top - viewTop()));
    const drawnAtStart = parent.children.length;
    let complete = false;
    for (let step = 0; step < MAX_STEPS && performance.now() < listDeadline && chars < MAX_CHARS && parent.isConnected; step++) {
      collect();
      const before = position();
      await scrollAndSettle(parent, position, () => scrollTo(before + viewHeight() * 0.9));
      if (position() === before || parent.getBoundingClientRect().bottom <= viewTop()) {
        collect();
        complete = true;
        break;
      }
    }
    if (rows.size > drawnAtStart) {
      found.push({ rows: [...rows].sort(([left], [right]) => left - right).map(([, text]) => text), complete });
    }
  }

  for (const [scroller, top] of savedTops) {
    scroller.scrollTo({ top, behavior: 'instant' });
  }
  window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });

  return found;
}
