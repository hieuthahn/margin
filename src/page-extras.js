/**
 * Collect what Readability drops from one frame: comments, open shadow roots, tables, images and linked files. Runs in the page.
 * @returns {{
 *   url: string,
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

  const allElements = (root) => {
    const found = [];
    const visit = (node) => {
      for (const element of node.querySelectorAll('*')) {
        found.push(element);
        if (element.shadowRoot) {
          visit(element.shadowRoot);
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
      groups.set(signature, [...groups.get(signature) ?? [], element]);
    }
  }
  const textOf = (element) => clean(element.innerText ?? element.textContent);
  const repeated = [...groups.values()]
    .map((members) => members.filter((member) => !members.some((other) => other !== member && other.contains(member))))
    .filter((members) => members.length >= 2 && members.reduce((sum, member) => sum + textOf(member).length, 0) / members.length >= 15);
  const candidates = repeated.flat();
  const commentItems = candidates.filter((item) => !candidates.some((other) => other !== item && other.contains(item)));
  const comments = [...new Set(commentItems.map(textOf).filter((text) => text.length >= 2))].slice(0, MAX_ITEMS * 4);

  const bodyText = document.body?.innerText ?? '';
  const readShadow = (root) => [...root.childNodes].map((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(node.tagName)) {
      return '';
    }

    return `${node.shadowRoot ? readShadow(node.shadowRoot) : ''}\n${readShadow(node)}`;
  }).join(' ');
  const shadowParts = [];
  for (const host of elements.filter((element) => element.shadowRoot && element.getRootNode() === document)) {
    const text = clean(readShadow(host.shadowRoot));
    if (text.length >= 20 && !bodyText.includes(text.slice(0, 60))) {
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
  for (const image of elements.filter((element) => element.tagName === 'IMG')) {
    const src = image.currentSrc || image.src;
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!/^(https?:|data:image\/)/.test(src) || width < 64 || height < 64 || seenImages.has(src) || images.length >= MAX_ITEMS) {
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
    text: clean(bodyText),
    comments,
    shadowText: shadowParts.join('\n\n'),
    tables,
    images,
    files,
  };
}

/**
 * Download a page resource with the page's own cookies and return it as a data URL. Runs in the page.
 * @param {string} url
 * @param {number} maxBytes
 * @returns {Promise<{ dataUrl?: string, type?: string, error?: string }>}
 */
export async function fetchPageResource (url, maxBytes) {
  try {
    const response = await fetch(url, { credentials: 'include' });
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
