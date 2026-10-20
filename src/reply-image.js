const SKIPPED_PARTS = '.reply-actions, .suggestions, .feedback-form';
const STATIC_PROPERTY = /^(animation|transition)/;

/**
 * Copy the computed style of every element onto its clone, so the clone renders alike outside the page.
 * @param {Element} source
 * @param {Element} clone
 */
function inlineStyles (source, clone) {
  const computed = getComputedStyle(source);
  for (const name of computed) {
    if (!STATIC_PROPERTY.test(name)) {
      clone.style.setProperty(name, computed.getPropertyValue(name));
    }
  }
  [...source.children].forEach((child, index) => inlineStyles(child, clone.children[index]));
}

/**
 * Clone a reply without its toolbar and suggestions, with every style inlined.
 * @param {HTMLElement} element
 * @returns {HTMLElement}
 */
function styledClone (element) {
  const clone = element.cloneNode(true);
  inlineStyles(element, clone);
  for (const part of clone.querySelectorAll(SKIPPED_PARTS)) {
    part.remove();
  }
  clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  clone.style.margin = '0';

  return clone;
}

/**
 * Render a reply as it shows on screen to a PNG on the panel background.
 * @param {HTMLElement} element
 * @param {{ scale?: number }} options
 * @returns {Promise<Blob>}
 */
export async function replyToPng (element, { scale = 2 } = {}) {
  const padding = 16;
  const parts = [...element.querySelectorAll(SKIPPED_PARTS)];
  const bottom = parts.length ? Math.min(...parts.map((part) => part.getBoundingClientRect().top)) : element.getBoundingClientRect().bottom;
  const { top, width } = element.getBoundingClientRect();
  const height = Math.ceil(bottom - top);
  const clone = styledClone(element);
  clone.style.height = `${height}px`;
  clone.style.overflow = 'hidden';
  const markup = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((width + padding * 2) * scale);
  canvas.height = Math.ceil((height + padding * 2) * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.drawImage(image, padding, padding);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The reply could not be drawn as an image.'))), 'image/png');
  });
}
