const OPEN_EASING = 'cubic-bezier(0.34, 1.32, 0.64, 1)';
const BEAM_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const CLOSE_EASING = 'cubic-bezier(0.4, 0, 1, 1)';
const SCREEN_EDGE_PX = 6;
const LIFT_PX = 10;
const ITEM_GAP_PX = 8;
const RING_FLARE_PX = 150;
const RING_GAP_PX = 14;
const RING_SAG = 0.45;
const BEAM_PAD_DEG = 14;
const BEAM_HALF_DEG = 26;
const GLOW_LIFT_PX = 90;
const BEAM_HEADROOM_PX = 24;

/**
 * Tell whether the reader asked the system for less motion.
 * @returns {boolean}
 */
export function reducedMotion () {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Split items into rings from the inner one out, as even as possible, with any extra item on an outer ring.
 * @param {number} total
 * @param {number} cap
 * @returns {Array<number>}
 */
function ringSizes (total, cap) {
  if (total <= Math.min(3, cap)) {
    return [total];
  }
  const rings = Math.max(2, Math.ceil(total / cap));
  const base = Math.floor(total / rings);

  return Array.from({ length: rings }, (_, index) => base + (index >= rings - (total % rings) ? 1 : 0));
}

/**
 * Tell whether two boxes come closer than the gap.
 * @param {{ left: number, top: number, right: number, bottom: number }} a
 * @param {{ left: number, top: number, right: number, bottom: number }} b
 * @returns {boolean}
 */
function crowded (a, b) {
  return a.left < b.right + ITEM_GAP_PX && b.left < a.right + ITEM_GAP_PX && a.top < b.bottom + ITEM_GAP_PX && b.top < a.bottom + ITEM_GAP_PX;
}

/**
 * Lay the items on shallow arcs above the apex, each ring flared wider than the one inside it and bent deeper when its items would touch.
 * @param {Array<{ index: number, width: number, height: number }>} sizes
 * @param {{ x: number, y: number }} apex
 * @param {{ left: number, right: number }} bounds
 * @param {number} cap
 * @returns {Array<{ index: number, left: number, top: number, right: number, bottom: number, ring: number, spread: number }>}
 */
function fanRings (sizes, apex, bounds, cap) {
  const room = bounds.right - bounds.left;
  const height = Math.max(...sizes.map((size) => size.height));
  const sorted = [...sizes].sort((a, b) => a.width - b.width);
  const rings = ringSizes(sorted.length, cap).map((count) => sorted.splice(0, count));
  const spans = [];
  for (const [ring, members] of rings.entries()) {
    const packed = members.reduce((sum, size) => sum + size.width, 0) + ITEM_GAP_PX * 4 * (members.length - 1);
    spans.push(Math.min(room, Math.max(packed, ring === 0 ? 0 : spans[ring - 1] + RING_FLARE_PX)));
  }
  const widest = Math.max(...spans);
  const centre = Math.min(Math.max(apex.x, bounds.left + widest / 2), bounds.right - widest / 2);
  const boxes = [];
  let base = apex.y - height * 1.4;
  for (const [ring, members] of rings.entries()) {
    const used = members.reduce((sum, size) => sum + size.width, 0);
    const gap = members.length > 1 ? (spans[ring] - used) / (members.length - 1) : 0;
    let x = centre - spans[ring] / 2;
    const placed = members.map((size) => {
      const middle = x + size.width / 2;
      x += size.width + gap;

      return { size, dx: middle - centre };
    });
    const reach = Math.max(...placed.map(({ dx }) => Math.abs(dx)), 1);
    let sag = height * (RING_SAG + ring * 0.25);
    for (let tries = 0; tries < 80; tries += 1) {
      const ringBoxes = placed.map(({ size, dx }) => {
        const y = base + sag * (dx / reach) ** 2;

        return { index: size.index, ring, spread: Math.abs(dx), left: centre + dx - size.width / 2, right: centre + dx + size.width / 2, top: y - size.height / 2, bottom: y + size.height / 2 };
      });
      if (ringBoxes.some((box, at) => ringBoxes.some((other, index) => index > at && crowded(box, other)))) {
        sag += 4;
      } else if (ringBoxes.some((box) => box.bottom > apex.y || boxes.some((other) => crowded(box, other)))) {
        base -= 4;
      } else {
        boxes.push(...ringBoxes);
        break;
      }
    }
    base -= height + RING_GAP_PX;
  }

  return boxes;
}

/**
 * Lay the items on the fan, three to a ring when they fit the window and two when they do not.
 * @param {Array<{ index: number, width: number, height: number }>} sizes
 * @param {{ x: number, y: number }} apex
 * @param {{ left: number, right: number }} bounds
 * @returns {Array<{ index: number, left: number, top: number, right: number, bottom: number, ring: number, spread: number }>}
 */
function fitFan (sizes, apex, bounds) {
  const wide = fanRings(sizes, apex, bounds, 3);
  const fits = wide.length === sizes.length && wide.every((box) => box.left >= bounds.left - 0.5 && box.right <= bounds.right + 0.5);

  return fits ? wide : fanRings(sizes, apex, bounds, 2);
}

/**
 * Build the floating tray of a skill set, with the light beam behind its items.
 * @param {{ id: string, label: string, group: string, items: Array<HTMLElement> }} options
 * @returns {HTMLElement}
 */
export function buildTray ({ id, label, group, items }) {
  const tray = document.createElement('div');
  tray.className = 'preset-tray';
  tray.id = id;
  tray.dataset.group = group;
  tray.setAttribute('role', 'group');
  tray.setAttribute('aria-label', label);
  const beam = document.createElement('div');
  beam.className = 'preset-beam';
  beam.setAttribute('aria-hidden', 'true');
  tray.append(beam, ...items);

  return tray;
}

/**
 * Spread the tray's items on a fan above the toggle, inside the window, in reading order, and aim the beam across the fan.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 * @param {HTMLElement} host
 */
export function placeTray (tray, toggle, host) {
  const box = host.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const anchor = toggle.getBoundingClientRect();
  const apex = { x: anchor.left + anchor.width / 2, y: anchor.top - LIFT_PX };
  const items = [...tray.querySelectorAll('.preset-item')];
  const boxes = fitFan(items.map((item, index) => ({ index, width: item.offsetWidth, height: item.offsetHeight })), apex, { left: SCREEN_EDGE_PX, right: width - SCREEN_EDGE_PX });
  const top = Math.min(...boxes.map((spot) => spot.top)) - BEAM_HEADROOM_PX;
  tray.style.left = `${-box.left}px`;
  tray.style.width = `${width}px`;
  tray.style.bottom = `${box.bottom - apex.y}px`;
  tray.style.height = `${apex.y - top}px`;
  const reading = [...boxes].sort((a, b) => b.ring - a.ring || a.left - b.left);
  for (const spot of reading) {
    const item = items[spot.index];
    item.style.left = `${spot.left}px`;
    item.style.top = `${spot.top - top}px`;
    item.dataset.spread = String(spot.spread);
    item.dataset.ring = String(spot.ring);
    tray.append(item);
  }
  const centres = boxes.map((spot) => ({ x: (spot.left + spot.right) / 2, y: (spot.top + spot.bottom) / 2 }));
  const angles = centres.map((point) => (Math.atan2(apex.y - point.y, point.x - apex.x) * 180) / Math.PI);
  const middle = (Math.max(...angles) + Math.min(...angles)) / 2;
  const half = Math.min((Math.max(...angles) - Math.min(...angles)) / 2, BEAM_HALF_DEG);
  const left = Math.min(...boxes.map((spot) => spot.left));
  const right = Math.max(...boxes.map((spot) => spot.right));
  const highest = Math.min(...boxes.map((spot) => spot.top));
  tray.style.setProperty('--apex', `${apex.x}px`);
  tray.style.setProperty('--beam-from', `${90 - middle - half - BEAM_PAD_DEG}deg`);
  tray.style.setProperty('--beam-span', `${(half + BEAM_PAD_DEG) * 2}deg`);
  tray.style.setProperty('--beam-reach', `${Math.max(...centres.map((point) => Math.hypot(point.x - apex.x, apex.y - point.y))) + 40}px`);
  tray.style.setProperty('--glow-x', `${(left + right) / 2}px`);
  tray.style.setProperty('--glow-y', `${(highest + apex.y) / 2 - top + GLOW_LIFT_PX}px`);
  tray.style.setProperty('--glow-w', `${(right - left) / 2 + 48}px`);
  tray.style.setProperty('--glow-h', `${(apex.y - highest) / 2 + 40}px`);
  tray.style.setProperty('--drop', `${LIFT_PX}px`);
}

/**
 * Measure how far each item sits from the toggle, the middle of the fan and the inner ring first.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 * @returns {Array<{ item: HTMLElement, from: string, ring: number }>}
 */
function offsetsFrom (tray, toggle) {
  const origin = toggle.getBoundingClientRect();

  return [...tray.querySelectorAll('.preset-item')].map((item) => {
    const box = item.getBoundingClientRect();
    const dx = origin.left + origin.width / 2 - (box.left + box.width / 2);
    const dy = origin.top + origin.height / 2 - (box.top + box.height / 2);

    return { item, ring: Number(item.dataset.ring), spread: Number(item.dataset.spread), from: `translate(${dx}px, ${dy}px) scale(0.4)` };
  }).sort((a, b) => a.spread - b.spread || a.ring - b.ring);
}

/**
 * Open the beam from its middle outward, then fan the items out of the toggle from the middle to the edges.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 */
export function fanOut (tray, toggle) {
  if (reducedMotion()) {
    return;
  }
  tray.querySelector('.preset-beam').animate([{ opacity: 0, transform: 'scale(0.08, 0.3)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: BEAM_EASING });
  for (const [order, { item, ring, from }] of offsetsFrom(tray, toggle).entries()) {
    item.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: 400, delay: 50 + order * 40 + ring * 20, easing: OPEN_EASING, fill: 'backwards' });
  }
}

/**
 * Freeze an element where its running animation has it, so a reversal starts from there instead of jumping.
 * @param {HTMLElement} element
 * @returns {{ opacity: string, transform: string }}
 */
function currentPose (element) {
  const { opacity, transform } = getComputedStyle(element);
  for (const animation of element.getAnimations()) {
    animation.cancel();
  }

  return { opacity, transform };
}

/**
 * Fold the items back into the toggle and dim the beam, then take the tray away.
 * @param {HTMLElement} tray
 * @param {HTMLElement | null} toggle
 * @returns {Promise<void>}
 */
export async function foldAway (tray, toggle) {
  tray.classList.add('is-leaving');
  tray.inert = true;
  if (!reducedMotion() && toggle?.isConnected) {
    const beam = tray.querySelector('.preset-beam');
    const poses = new Map([beam, ...tray.querySelectorAll('.preset-item')].map((element) => [element, currentPose(element)]));
    const animations = offsetsFrom(tray, toggle).reverse().map(({ item, from }) => item.animate([poses.get(item), { opacity: 0, transform: from }], { duration: 180, easing: CLOSE_EASING, fill: 'forwards' }));
    animations.push(beam.animate([poses.get(beam), { opacity: 0, transform: 'scale(0.08, 0.3)' }], { duration: 220, easing: CLOSE_EASING, fill: 'forwards' }));
    await Promise.all(animations.map((animation) => animation.finished)).catch(() => {});
  }
  tray.remove();
}
