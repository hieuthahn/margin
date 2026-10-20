const OPEN_EASING = 'cubic-bezier(0.34, 1.32, 0.64, 1)';
const BEAM_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const CLOSE_EASING = 'cubic-bezier(0.4, 0, 1, 1)';
const ROW_FLARE_PX = 36;
const EDGE_PX = 8;
const LIFT_PX = 10;

/**
 * Tell whether the reader asked the system for less motion.
 * @returns {boolean}
 */
export function reducedMotion () {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Count the items of each row from the tip of the cone up: one, then two, then up to the cap, never narrowing.
 * @param {number} total
 * @param {number} cap
 * @returns {Array<number>}
 */
function coneRows (total, cap) {
  const sizes = [];
  for (let left = total; left > 0; left -= sizes.at(-1)) {
    sizes.push(Math.min(sizes.length + 1, cap, left));
  }
  while (sizes.length > 1 && sizes.at(-1) < sizes.at(-2)) {
    const extra = sizes.pop();
    sizes[sizes.length - 1] += extra;
  }

  return sizes;
}

/**
 * Pack items into cone rows, the shortest labels at the tip, and return the rows top first.
 * @param {Array<HTMLElement>} items
 * @param {number} cap
 * @returns {Array<HTMLElement>}
 */
function packRows (items, cap) {
  const sorted = [...items].sort((a, b) => a.textContent.length - b.textContent.length);
  const rows = coneRows(sorted.length, cap).map((size) => {
    const row = document.createElement('div');
    row.className = 'preset-row';
    row.append(...sorted.splice(0, size));

    return row;
  });

  return rows.reverse();
}

/**
 * Build the floating tray of a skill set, with the light beam behind its rows.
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
  tray.append(beam, ...packRows(items, 3));

  return tray;
}

/**
 * Widen each row over the one below it, and bow its outer items down so the top edge curves like a lit cone.
 * @param {Array<HTMLElement>} rows rows top first
 * @param {number} room
 */
function flare (rows, room) {
  for (const row of rows) {
    row.style.columnGap = '';
  }
  for (let index = rows.length - 2; index >= 0; index -= 1) {
    const row = rows[index];
    const count = row.children.length;
    const want = rows[index + 1].offsetWidth + ROW_FLARE_PX;
    if (count > 1 && row.offsetWidth < want) {
      const items = [...row.children].reduce((sum, item) => sum + item.offsetWidth, 0);
      row.style.columnGap = `${Math.max(Math.min((want - items) / (count - 1), (room - items) / (count - 1)), 6)}px`;
    }
    const middle = (count - 1) / 2;
    for (const [position, item] of [...row.children].entries()) {
      item.style.translate = `0 ${Math.round(Math.abs(position - middle) ** 2 * 4)}px`;
    }
  }
}

/**
 * Float the tray above its toggle, centre each row on the toggle as far as the panel allows, and aim the beam.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 * @param {HTMLElement} host
 */
export function placeTray (tray, toggle, host) {
  const room = host.clientWidth - EDGE_PX * 2;
  let rows = [...tray.querySelectorAll('.preset-row')];
  if (rows.some((row) => row.scrollWidth > room) && rows.some((row) => row.children.length > 2)) {
    const items = rows.flatMap((row) => [...row.children]);
    rows.forEach((row) => row.remove());
    rows = packRows(items, 2);
    tray.append(...rows);
  }
  tray.style.left = `${EDGE_PX}px`;
  tray.style.width = `${room}px`;
  flare(rows, room);
  const box = host.getBoundingClientRect();
  const anchor = toggle.getBoundingClientRect();
  const apex = anchor.left + anchor.width / 2 - box.left - EDGE_PX;
  for (const row of rows) {
    row.style.marginInlineStart = `${Math.max(0, Math.min(apex - row.offsetWidth / 2, room - row.offsetWidth))}px`;
  }
  const top = rows[0];
  const topLeft = Number.parseFloat(top.style.marginInlineStart);
  tray.style.bottom = `${box.bottom - anchor.top + LIFT_PX}px`;
  tray.style.setProperty('--apex', `${apex}px`);
  tray.style.setProperty('--beam-left', `${topLeft}px`);
  tray.style.setProperty('--beam-right', `${topLeft + top.offsetWidth}px`);
  tray.style.setProperty('--drop', `${LIFT_PX}px`);
}

/**
 * Measure how far each item sits from the toggle, tip rows first.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 * @returns {Array<{ item: HTMLElement, from: string, row: number }>}
 */
function offsetsFrom (tray, toggle) {
  const origin = toggle.getBoundingClientRect();
  const rows = [...tray.querySelectorAll('.preset-row')].reverse();

  return rows.flatMap((row, index) => [...row.children].map((item) => {
    const box = item.getBoundingClientRect();
    const dx = origin.left + origin.width / 2 - (box.left + box.width / 2);
    const dy = origin.top + origin.height / 2 - (box.top + box.height / 2);

    return { item, row: index, from: `translate(${dx}px, ${dy}px) scale(0.4)` };
  }));
}

/**
 * Light the beam, then fan the items out of the toggle row by row from the tip.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 */
export function fanOut (tray, toggle) {
  if (reducedMotion()) {
    return;
  }
  tray.querySelector('.preset-beam').animate([{ opacity: 0, transform: 'scaleY(0.15)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: BEAM_EASING });
  for (const [order, { item, row, from }] of offsetsFrom(tray, toggle).entries()) {
    item.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 40 + row * 50 + order * 12, easing: OPEN_EASING, fill: 'backwards' });
  }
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
    const animations = offsetsFrom(tray, toggle).map(({ item, from }) => item.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: from }], { duration: 180, easing: CLOSE_EASING, fill: 'forwards' }));
    animations.push(tray.querySelector('.preset-beam').animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scaleY(0.15)' }], { duration: 220, easing: CLOSE_EASING, fill: 'forwards' }));
    await Promise.all(animations.map((animation) => animation.finished)).catch(() => {});
  }
  tray.remove();
}
