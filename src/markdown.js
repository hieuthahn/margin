import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { enhanceCodeBlocks } from './code-blocks.js';
import { holdDiagramSpace, renderDiagrams } from './diagrams.js';

export { copyCodeBlock, toggleCodeBlock } from './code-blocks.js';
export { renderDiagrams, toggleDiagramCode } from './diagrams.js';
import { createOpenCode } from './stream-open-block.js';
import { correctScopeCounts } from './scope-count.js';
import { parseSuggestions, visibleReply } from './suggestions.js';
import { linkifyTimestamps } from './timestamps.js';

const INLINE_IMAGE = /^data:image\//i;
const CODE_LANGUAGE = /^language-[\w+#-]+$/;
const PURIFY_OPTIONS = Object.freeze({
  RETURN_DOM_FRAGMENT: true,
  FORBID_TAGS: ['style', 'form', 'button', 'select', 'textarea', 'dialog', 'video', 'audio', 'source', 'picture', 'track', 'svg', 'math'],
  FORBID_ATTR: ['style', 'id', 'name', 'srcset', 'background', 'poster', 'ping', 'action', 'formaction'],
  ALLOW_DATA_ATTR: false,
});

/**
 * Escape text for an HTML attribute or element body.
 * @param {string} text
 * @returns {string}
 */
function escapeHtml (text) {
  return text.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);
}

marked.use({
  renderer: {
    image ({ href, text }) {
      return INLINE_IMAGE.test(href) ? false : `<a href="${escapeHtml(href)}">${escapeHtml(text || href)}</a>`;
    },
  },
});

// A reply can carry text injected by the page it read, so it must not load remote media, restyle the panel or mimic its controls.
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName === 'src' && !INLINE_IMAGE.test(data.attrValue)) {
    data.keepAttr = false;
  } else if (data.attrName === 'class') {
    data.attrValue = data.attrValue.split(/\s+/).filter((name) => CODE_LANGUAGE.test(name)).join(' ');
    data.keepAttr = Boolean(data.attrValue);
  }
});
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName === 'INPUT' && node.getAttribute('type') !== 'checkbox') {
    node.remove();
  }
});

/**
 * Convert Markdown to a sanitized fragment with safe external links.
 * @param {string} markdown
 * @param {{ timestamps?: boolean, breaks?: boolean, diagrams?: boolean }} options diagrams holds space for mermaid blocks drawn later
 * @returns {DocumentFragment}
 */
export function markdownToFragment (markdown, { timestamps = false, breaks = false, diagrams = false } = {}) {
  const fragment = DOMPurify.sanitize(marked.parse(markdown, { breaks }), PURIFY_OPTIONS);
  for (const link of fragment.querySelectorAll('a')) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  if (timestamps) {
    linkifyTimestamps(fragment);
  }
  markTaskItems(fragment);
  enhanceCodeBlocks(fragment);
  if (diagrams) {
    holdDiagramSpace(fragment);
  }
  addColorSwatches(fragment);

  return fragment;
}

/**
 * Tag GFM task list checkboxes so they can be styled without bullets and ticked once the reply is final.
 * @param {DocumentFragment} root
 */
function markTaskItems (root) {
  for (const box of root.querySelectorAll('li input[type="checkbox"]')) {
    box.classList.add('task-check');
    box.disabled = true;
    box.closest('li').classList.add('task-item');
  }
}

const TASK_MARKER = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)])[ \t]+)\[([ xX])\](?=\s|$)/;

/**
 * Flip the nth task marker in Markdown, skipping code fences; null when the markers do not match the rendered count.
 * @param {string} markdown
 * @param {number} index
 * @param {boolean} checked
 * @param {number} expected
 * @returns {string | null}
 */
export function toggleTask (markdown, index, checked, expected) {
  const lines = markdown.split('\n');
  const markers = [];
  let insideFence = false;
  lines.forEach((line, lineIndex) => {
    if (/^\s*(```|~~~)/.test(line)) {
      insideFence = !insideFence;
    } else if (!insideFence && TASK_MARKER.test(line)) {
      markers.push(lineIndex);
    }
  });
  if (markers.length !== expected || index < 0 || index >= markers.length) {
    return null;
  }
  const lineIndex = markers[index];
  lines[lineIndex] = lines[lineIndex].replace(TASK_MARKER, (_, prefix) => `${prefix}[${checked ? 'x' : ' '}]`);

  return lines.join('\n');
}

/**
 * Put a small color swatch before inline code that holds a hex color, such as `#1A1C1E`.
 * @param {DocumentFragment} root
 */
function addColorSwatches (root) {
  for (const code of root.querySelectorAll(':not(pre) > code')) {
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(code.textContent.trim())) {
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = code.textContent.trim();
      code.prepend(swatch);
    }
  }
}

/**
 * Find the end of the last complete Markdown block, ignoring blank lines inside code fences.
 * @param {string} markdown
 * @returns {number}
 */
function findCommitBoundary (markdown) {
  let boundary = 0;
  let insideFence = false;
  let lineStart = 0;

  while (lineStart < markdown.length) {
    const lineEnd = markdown.indexOf('\n', lineStart);
    if (lineEnd === -1) {
      break;
    }
    const line = markdown.slice(lineStart, lineEnd);
    if (/^\s*(```|~~~)/.test(line)) {
      insideFence = !insideFence;
    }
    if (!insideFence && line.trim() === '' && lineStart > boundary) {
      boundary = lineEnd + 1;
    }
    lineStart = lineEnd + 1;
  }

  return boundary;
}

const FADE_MS = 360;
const DRAIN_FRAMES = 14;

/**
 * Wrap recently revealed text in fading spans, continuing each fade from its age so re-renders never restart it.
 * @param {HTMLElement} root
 * @param {Array<{ start: number, end: number, at: number }>} reveals text offsets within the root
 * @param {number} now
 */
function fadeReveals (root, reveals, now) {
  const live = reveals.filter((reveal) => now - reveal.at < FADE_MS);
  if (!live.length) {
    return;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node);
  }
  let offset = 0;
  for (const node of nodes) {
    const nodeStart = offset;
    offset += node.data.length;
    let current = node;
    let cursor = nodeStart;
    for (const reveal of live) {
      const from = Math.max(reveal.start, cursor);
      const to = Math.min(reveal.end, offset);
      if (from >= to) {
        continue;
      }
      const piece = from > cursor ? current.splitText(from - cursor) : current;
      const rest = to < offset ? piece.splitText(to - from) : null;
      const span = document.createElement('span');
      span.className = 'stream-fade';
      span.style.animationDelay = `${Math.round(reveal.at - now)}ms`;
      piece.replaceWith(span);
      span.append(piece);
      if (!rest) {
        break;
      }
      current = rest;
      cursor = to;
    }
  }
}

/**
 * Find how far to reveal next: drain the backlog in a few frames, always stopping at a word edge.
 * @param {string} markdown
 * @param {number} shown
 * @returns {number}
 */
function nextReveal (markdown, shown) {
  const backlog = markdown.length - shown;
  const target = shown + Math.max(3, Math.ceil(backlog / DRAIN_FRAMES));
  if (target >= markdown.length) {
    return markdown.length;
  }
  const space = markdown.slice(target).search(/\s/);

  return space === -1 ? markdown.length : target + space;
}

/** Hidden tabs draw no frames, so a drain stops waiting for the reveal after this long without one. */
const FRAME_STALL_MS = 250;

/**
 * Render streamed Markdown without re-rendering finished blocks, revealing words at an even pace with a soft fade.
 * @param {HTMLElement} container
 * @param {{ timestamps?: boolean }} options
 * @returns {{ push: (text: string) => void, drain: () => Promise<void>, finish: () => { markdown: string, suggestions: Array<string> } }}
 */
export function createStreamRenderer (container, streamOptions = {}) {
  const options = { ...streamOptions, diagrams: true };
  const committed = document.createElement('div');
  const tail = document.createElement('div');
  tail.className = 'stream-tail';
  const openCode = createOpenCode(tail);
  container.replaceChildren(committed, tail);
  container.setAttribute('aria-busy', 'true');
  const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;

  let raw = '';
  let shown = 0;
  let committedLength = 0;
  let tailText = 0;
  let reveals = [];
  let frame = 0;
  let finished = false;
  let drained = null;
  let renderedAt = 0;

  const renderTail = (open, now) => {
    const fragment = markdownToFragment(open, options);
    const scratch = document.createElement('div');
    scratch.append(fragment);
    const length = scratch.textContent.length;
    if (length > tailText) {
      reveals.push({ start: tailText, end: length, at: now });
    }
    tailText = length;
    reveals = reveals.filter((reveal) => now - reveal.at < FADE_MS);
    if (smooth) {
      fadeReveals(scratch, reveals, now);
    }
    tail.replaceChildren(...scratch.childNodes);
  };

  const render = () => {
    frame = 0;
    renderedAt = performance.now();
    if (finished) {
      return;
    }
    const markdown = visibleReply(raw);
    const now = performance.now();
    shown = smooth ? nextReveal(markdown, Math.min(shown, markdown.length)) : markdown.length;
    const visible = markdown.slice(0, shown);
    const boundary = findCommitBoundary(visible);
    if (boundary > committedLength) {
      committed.append(markdownToFragment(visible.slice(committedLength, boundary), options));
      renderDiagrams(committed).catch(() => {});
      committedLength = boundary;
      tailText = 0;
      reveals = [];
      openCode.release();
    }
    const open = visible.slice(committedLength);
    const grown = openCode.grow(open);
    if (grown === null) {
      renderTail(open, now);
      openCode.adopt(open);
    } else {
      tailText += grown;
    }
    if (shown < markdown.length) {
      frame = requestAnimationFrame(render);
    } else if (drained) {
      drained.resolve();
      drained = null;
    }
  };

  const releaseWhenFramesStall = (since) => {
    setTimeout(() => {
      if (!drained) {
        return;
      }
      if (performance.now() - Math.max(renderedAt, since) >= FRAME_STALL_MS) {
        drained.resolve();
        drained = null;
      } else {
        releaseWhenFramesStall(since);
      }
    }, FRAME_STALL_MS);
  };

  return {
    push (text) {
      raw += text;
      if (!frame) {
        frame = requestAnimationFrame(render);
      }
    },
    drain () {
      if (finished || shown >= visibleReply(raw).length) {
        return Promise.resolve();
      }
      if (!drained) {
        let resolve;
        const promise = new Promise((done) => {
          resolve = done;
        });
        drained = { promise, resolve };
      }
      if (!frame) {
        frame = requestAnimationFrame(render);
      }
      releaseWhenFramesStall(performance.now());

      return drained.promise;
    },
    finish () {
      const streamed = visibleReply(raw);
      const markdown = correctScopeCounts(streamed);
      cancelAnimationFrame(frame);
      if (markdown === streamed) {
        committed.append(markdownToFragment(markdown.slice(committedLength), options));
      } else {
        committed.replaceChildren(markdownToFragment(markdown, options));
      }
      committedLength = markdown.length;
      tail.replaceChildren();
      container.removeAttribute('aria-busy');
      finished = true;
      drained?.resolve();

      return { markdown, suggestions: parseSuggestions(raw) };
    },
  };
}
