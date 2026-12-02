const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const SCREEN_EDGE_PX = 6;
const GAP_PX = 6;
const MIN_HEIGHT_PX = 120;

/**
 * Tell whether the reader asked the system for less motion.
 * @returns {boolean}
 */
export function reducedMotion () {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Build the popover of a skill set, titled with the set's name.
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
  const title = document.createElement('div');
  title.className = 'preset-tray-title';
  title.setAttribute('aria-hidden', 'true');
  title.textContent = label;
  tray.append(title, ...items);

  return tray;
}

/**
 * Hang the popover above its toggle, inside the window, growing from the toggle's middle.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 * @param {HTMLElement} host
 */
export function placeTray (tray, toggle, host) {
  const box = host.getBoundingClientRect();
  const anchor = toggle.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const left = Math.max(SCREEN_EDGE_PX, Math.min(anchor.left, width - SCREEN_EDGE_PX - tray.offsetWidth));
  tray.style.left = `${left - box.left}px`;
  tray.style.bottom = `${box.bottom - anchor.top + GAP_PX}px`;
  tray.style.maxHeight = `${Math.max(MIN_HEIGHT_PX, anchor.top - GAP_PX - SCREEN_EDGE_PX)}px`;
  tray.style.transformOrigin = `${anchor.left + anchor.width / 2 - left}px 100%`;
}

/**
 * Scale the popover in from its toggle, or only fade it in under reduced motion.
 * @param {HTMLElement} tray
 */
export function popIn (tray) {
  const frames = reducedMotion()
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ opacity: 0, transform: 'translateY(4px) scale(0.96)' }, { opacity: 1, transform: 'none' }];
  tray.animate(frames, { duration: reducedMotion() ? 120 : 180, easing: EASE_OUT });
}

/**
 * Fade the popover out from wherever its opening has it, then take it away.
 * @param {HTMLElement} tray
 * @returns {Promise<void>}
 */
export async function foldAway (tray) {
  tray.classList.add('is-leaving');
  tray.inert = true;
  const { opacity, transform } = getComputedStyle(tray);
  for (const animation of tray.getAnimations()) {
    animation.cancel();
  }
  const to = reducedMotion() ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.98)' };
  await tray.animate([reducedMotion() ? { opacity } : { opacity, transform }, to], { duration: 120, easing: EASE_OUT, fill: 'forwards' }).finished.catch(() => {});
  tray.remove();
}
