const ICON_SIZE = 32;
const GLOBE_PROBE_PAGE = 'https://globe-probe.invalid/';
const RETRY_AFTER_MS = 30_000;
const checkedIcons = new Map();
let globePixels = null;

/**
 * Build the address of the icon the browser holds for a page.
 * @param {string} pageUrl
 * @returns {string}
 */
function iconSource (pageUrl) {
  const source = new URL(chrome.runtime.getURL('/_favicon/'));
  source.searchParams.set('pageUrl', pageUrl);
  source.searchParams.set('size', String(ICON_SIZE));

  return source.href;
}

/**
 * Load an image.
 * @param {string} href
 * @returns {Promise<HTMLImageElement | null>} null when the image cannot be loaded
 */
function loadImage (href) {
  return new Promise((resolve) => {
    const icon = new Image();
    icon.alt = '';
    icon.addEventListener('load', () => resolve(icon), { once: true });
    icon.addEventListener('error', () => resolve(null), { once: true });
    icon.src = href;
  });
}

/**
 * Read the pixels of an icon drawn at the icon size.
 * @param {HTMLImageElement} icon
 * @returns {Uint8ClampedArray | null} null when the browser blocks reading it back
 */
function readPixels (icon) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(icon, 0, 0, ICON_SIZE, ICON_SIZE);

    return context.getImageData(0, 0, ICON_SIZE, ICON_SIZE).data;
  } catch {
    return null;
  }
}

/**
 * Read the pixels of the generic globe the browser answers with for a page it has no icon for, and try again after a failure.
 * @returns {Promise<Uint8ClampedArray | null>}
 */
async function readGlobePixels () {
  globePixels ??= loadImage(iconSource(GLOBE_PROBE_PAGE)).then((icon) => {
    const pixels = icon && readPixels(icon);
    if (!pixels) {
      globePixels = null;
    }

    return pixels;
  });

  return globePixels;
}

/**
 * Compare the icon of an origin with the globe.
 * @param {string} origin
 * @returns {Promise<{ href: string | null, settled: boolean, failed?: boolean }>} href is null for a globe or any failed comparison, settled is false for a failure worth retrying at once, and failed marks an icon that did not load
 */
async function checkIcon (origin) {
  const href = iconSource(origin);
  const icon = await loadImage(href);
  if (!icon) {
    return { href: null, settled: true, failed: true };
  }
  const pixels = readPixels(icon);
  const globe = pixels && await readGlobePixels();
  if (!globe) {
    return { href: null, settled: false };
  }
  const isGlobe = pixels.length === globe.length && pixels.every((value, index) => value === globe[index]);

  return { href: isGlobe ? null : href, settled: true };
}

/**
 * Load the site icon the browser holds for a page, or null when it has none or cannot be told from the globe, so the caller keeps its letter.
 * @param {string} url the stored address of a page
 * @returns {Promise<HTMLImageElement | null>}
 */
export async function loadSiteIcon (url) {
  let origin = '';
  try {
    const parsed = new URL(url);
    origin = /^https?:$/.test(parsed.protocol) ? `${parsed.origin}/` : '';
  } catch {
    origin = '';
  }
  if (!origin) {
    return null;
  }
  if (!checkedIcons.has(origin) || Date.now() >= checkedIcons.get(origin).retryAt) {
    const entry = { retryAt: Infinity };
    entry.result = checkIcon(origin).then((checked) => {
      if (!checked.settled) {
        checkedIcons.delete(origin);
      } else if (checked.failed) {
        entry.retryAt = Date.now() + RETRY_AFTER_MS;
      }

      return checked.href;
    });
    checkedIcons.set(origin, entry);
  }
  const href = await checkedIcons.get(origin).result;

  return href ? loadImage(href) : null;
}
