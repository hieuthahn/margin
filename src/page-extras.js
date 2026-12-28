/**
 * Collect what Readability drops from one frame: comments, shadow roots, tables, images and linked files. Runs in the page.
 * @returns {{
 *   url: string,
 *   origin: string,
 *   loadingOrigin: string,
 *   text: string,
 *   comments: Array<string>,
 *   shadowText: string,
 *   tables: Array<string>,
 *   images: Array<{ src: string, alt: string, width: number, height: number }>,
 *   files: Array<{ href: string, text: string, ext: string }>,
 * }}
 */
export function collectPageExtras () {
  const MAX_ITEMS = 60;
  const FILE_EXT = /\.(pdf|docx?|xlsx?|csv|pptx?|txt|md|rtf|odt|ods|zip|json)(?:$|[?#])/i;
  const COMMENT_WORD = /comment|reply|replies|review|discussion|bình[\s-]?luận|trả[\s-]?lời|đánh[\s-]?giá/i;
  const clean = (value) => String(value ?? '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*/g, '\n').trim();

  // The document counts as loading until its deferred scripts ran, and a blank one while the address of its frame has not answered yet.
  const loadingOrigin = () => {
    const isParsing = document.readyState === 'loading' || (document.readyState === 'interactive' && performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd === 0);
    try {
      const awaited = location.href === 'about:blank' && self.frameElement?.loading !== 'lazy' ? new URL(self.frameElement?.src ?? '') : null;

      return /^https?:/.test(awaited?.href ?? '') ? awaited.origin : isParsing ? self.origin : '';
    } catch {
      return isParsing ? self.origin : '';
    }
  };

  const roots = new Map();
  const shadowRootOf = (element) => {
    try {
      return element.openOrClosedShadowRoot ?? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(element) ?? element.shadowRoot;
    } catch {
      return element.shadowRoot;
    }
  };
  const allElements = (root) => {
    const found = [];
    const visit = (node) => {
      for (const element of node.querySelectorAll('*')) {
        if (element.tagName === 'MARGIN-SIDEBAR') {
          continue;
        }
        found.push(element);
        const shadow = shadowRootOf(element);
        if (shadow) {
          roots.set(element, shadow);
          visit(shadow);
        }
      }
    };
    visit(root);

    return found;
  };
  const elements = allElements(document);

  const commentSignature = (element) => {
    const parts = [element.id, element.getAttribute('class'), element.getAttribute('data-testid'), element.getAttribute('aria-label'), element.getAttribute('itemtype'), element.tagName]
      .map((part) => String(part ?? ''));

    return parts.some((part) => COMMENT_WORD.test(part)) ? `${element.tagName}|${element.getAttribute('class') ?? ''}` : '';
  };
  const groups = new Map();
  for (const element of elements) {
    const signature = commentSignature(element);
    if (signature && !/^(SCRIPT|STYLE|BUTTON|SVG|PATH|INPUT|TEXTAREA|FORM|TIME|SPAN|A|LABEL|IMG)$/.test(element.tagName)) {
      groups.set(signature, groups.get(signature) ?? []);
      groups.get(signature).push(element);
    }
  }
  const texts = new Map();
  const textOf = (element) => {
    if (!texts.has(element)) {
      texts.set(element, clean(element.innerText ?? element.textContent));
    }

    return texts.get(element);
  };
  const outermost = (members) => {
    const all = new Set(members);
    const isInsideAnother = (member) => {
      for (let node = member.parentElement; node; node = node.parentElement) {
        if (all.has(node)) {
          return true;
        }
      }

      return false;
    };

    return members.filter((member) => !isInsideAnother(member));
  };
  const repeated = [...groups.values()]
    .map(outermost)
    .filter((members) => members.length >= 2 && members.reduce((sum, member) => sum + textOf(member).length, 0) / members.length >= 15);
  const candidates = repeated.flat();
  const commentItems = outermost(candidates);
  const comments = [...new Set(commentItems.map(textOf).filter((text) => text.length >= 2))].slice(0, MAX_ITEMS * 4);

  const bodyText = document.body?.innerText ?? '';
  const words = (text) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
  const bodyWords = words(bodyText);
  const readShadow = (root) => [...root.childNodes].map((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(node.tagName)) {
      return '';
    }

    return `${roots.has(node) ? readShadow(roots.get(node)) : ''}\n${readShadow(node)}`;
  }).join(' ');
  const shadowParts = [];
  for (const host of elements.filter((element) => roots.has(element) && element.getRootNode() === document)) {
    const text = clean(readShadow(roots.get(host)));
    if (text.length >= 20 && !bodyWords.includes(words(text))) {
      shadowParts.push(text);
    }
  }

  const tables = [...document.querySelectorAll('table')]
    .filter((table) => !table.parentElement?.closest('table') && table.rows.length >= 2)
    .slice(0, 20)
    .map((table) => [...table.rows]
      .slice(0, 200)
      .map((row) => `| ${[...row.cells].map((cell) => clean(cell.innerText).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`)
      .join('\n'));

  const seenImages = new Set();
  const images = [];
  // Lazy loaders keep the real address in a data attribute behind a tiny placeholder, as Defuddle's images.ts notes.
  const lazyAddress = (image) => {
    const value = image.dataset.src || image.dataset.original || image.dataset.lazySrc || image.dataset.srcset?.trim().split(/\s+/)[0] || '';
    try {
      return value ? new URL(value, document.baseURI).href : '';
    } catch {
      return '';
    }
  };
  for (const image of elements.filter((element) => element.tagName === 'IMG')) {
    const shown = image.currentSrc || image.src;
    const address = lazyAddress(image);
    const placeholder = !shown || (shown.startsWith('data:') && shown.length < 133) || !image.complete || image.naturalWidth < 64;
    const lazy = address && address !== shown && placeholder ? address : '';
    const src = lazy || shown;
    const loaded = !lazy && image.complete && image.naturalWidth > 0;
    const waiting = !loaded && (Boolean(lazy) || image.loading === 'lazy');
    // An image still waiting to load lays out as its placeholder or alt text, so only its attributes give its size.
    const width = loaded ? image.naturalWidth : Number(image.getAttribute('width')) || (waiting ? 0 : image.width);
    const height = loaded ? image.naturalHeight : Number(image.getAttribute('height')) || (waiting ? 0 : image.height);
    const sized = [width, height].every((side) => side >= 64 || (waiting && side === 0));
    if (!/^(https?:|data:image\/)/.test(src) || !sized || seenImages.has(src) || images.length >= MAX_ITEMS) {
      continue;
    }
    seenImages.add(src);
    images.push({ src: src.startsWith('data:') ? `${src.slice(0, 40)}…` : src, alt: clean(image.alt || image.title).slice(0, 200), width, height });
  }

  const seenFiles = new Set();
  const files = [];
  for (const link of elements.filter((element) => element.tagName === 'A' && element.href)) {
    const isFile = FILE_EXT.test(link.pathname ?? '') || link.hasAttribute('download');
    if (!isFile || !/^https?:/.test(link.href) || seenFiles.has(link.href) || files.length >= MAX_ITEMS) {
      continue;
    }
    seenFiles.add(link.href);
    const ext = (link.pathname.match(FILE_EXT)?.[1] ?? link.getAttribute('download')?.split('.').pop() ?? '').toLowerCase();
    files.push({ href: link.href, text: clean(link.innerText || link.getAttribute('download') || link.title).slice(0, 200), ext });
  }

  return {
    url: location.href,
    origin: self.origin,
    loadingOrigin: loadingOrigin(),
    text: clean(bodyText),
    comments,
    shadowText: shadowParts.join('\n\n'),
    tables,
    images,
    files,
  };
}

/**
 * Download a same-origin resource from the frame that listed it without following redirects. Runs in the page.
 * @param {string} url
 * @param {number} maxBytes
 * @param {string} expectedOrigin
 * @returns {Promise<{ dataUrl?: string, type?: string, error?: string }>}
 */
export async function fetchPageResource (url, maxBytes, expectedOrigin) {
  try {
    if (!expectedOrigin || expectedOrigin === 'null' || self.origin !== expectedOrigin) {
      return { error: 'the frame origin changed' };
    }
    const target = new URL(url, location.href);
    if (target.origin !== expectedOrigin) {
      return { error: 'the file is on another origin' };
    }
    const response = await fetch(target.href, { credentials: 'same-origin', redirect: 'manual' });
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      return { error: 'the file redirected to another address' };
    }
    if (!response.ok) {
      return { error: `HTTP ${response.status}` };
    }
    const blob = await response.blob();
    if (blob.size > maxBytes) {
      return { error: `the file is larger than ${Math.round(maxBytes / 1048576)} MB` };
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });

    return { dataUrl, type: blob.type };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}
