const ICON_SIZE = 32;
const GLOBE_PROBE_PAGE = 'https://globe-probe.invalid/';
let globePixels = null;

/**
 * Load the icon the browser holds for a page address.
 * @param {string} pageUrl
 * @returns {Promise<HTMLImageElement | null>} null when the browser refuses the request
 */
function loadIcon (pageUrl) {
  const source = new URL(chrome.runtime.getURL('/_favicon/'));
  source.searchParams.set('pageUrl', pageUrl);
  source.searchParams.set('size', String(ICON_SIZE));

  return new Promise((resolve) => {
    const icon = new Image();
    icon.alt = '';
    icon.addEventListener('load', () => resolve(icon), { once: true });
    icon.addEventListener('error', () => resolve(null), { once: true });
    icon.src = source.href;
  });
}

/**
 * Read the pixels of an icon drawn at the icon size.
 * @param {HTMLImageElement} icon
 * @returns {Uint8ClampedArray | null} null when the browser blocks reading it back
 */
function readPixels (icon) {
  const canvas = document.createElement('canvas');
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(icon, 0, 0, ICON_SIZE, ICON_SIZE);
  try {
    return context.getImageData(0, 0, ICON_SIZE, ICON_SIZE).data;
  } catch {
    return null;
  }
}

/**
 * Read the pixels of the generic globe the browser answers with for a page it has no icon for.
 * @returns {Promise<Uint8ClampedArray | null>}
 */
async function readGlobePixels () {
  globePixels ??= loadIcon(GLOBE_PROBE_PAGE).then((icon) => icon && readPixels(icon));

  return globePixels;
}

/**
 * Load the site icon the browser holds for a page, or null for an address with no icon so the caller keeps its letter.
 * @param {string} url the stored address of a page
 * @returns {Promise<HTMLImageElement | null>}
 */
export async function loadSiteIcon (url) {
  let origin;
  try {
    const parsed = new URL(url);
    origin = /^https?:$/.test(parsed.protocol) ? `${parsed.origin}/` : '';
  } catch {
    origin = '';
  }
  const icon = origin && await loadIcon(origin);
  if (!icon) {
    return null;
  }
  const [pixels, globe] = await Promise.all([readPixels(icon), readGlobePixels()]);
  const isGlobe = pixels && globe && pixels.length === globe.length && pixels.every((value, index) => value === globe[index]);

  return isGlobe ? null : icon;
}
