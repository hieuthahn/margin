import { t } from './i18n.js';
import { skillLabel } from './skills.js';
import { suggestedSkill } from './page-suggestions.js';
import { presetNav } from './panel-dom.js';
import { state } from './panel-state.js';

const GROUPS = Object.freeze(['read', 'dev', 'analyst', 'design', 'freelance', 'mine']);
const ROLE_GROUPS = Object.freeze({ general: 'read', developer: 'dev', analyst: 'analyst', designer: 'design', freelancer: 'freelance' });
const DEFAULT_PINS = Object.freeze(['summary', 'requirements', 'design', 'tasks']);
const PIN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
const CHEVRON_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const FAN_EASING = 'cubic-bezier(0.34, 1.36, 0.64, 1)';
const FOLD_EASING = 'cubic-bezier(0.4, 0, 1, 1)';
const TRAY_ID = 'preset-tray';
const CONE_FLARE_PX = 56;

let openGroup = '';
let motion = 0;

/**
 * Read which skills the user pinned or unpinned; skills left out keep their default.
 * @returns {Promise<Record<string, boolean>>}
 */
export async function loadPins () {
  const { skillPins } = await chrome.storage.local.get('skillPins');

  return skillPins ?? {};
}

/**
 * Tell whether a skill sits in the pinned row: the first four built-ins and the user's own skills start pinned.
 * @param {import('./skills.js').Skill} skill
 * @returns {boolean}
 */
function isPinned (skill) {
  return state.skillPins?.[skill.id] ?? (skill.source !== 'builtin' || DEFAULT_PINS.includes(skill.id));
}

/**
 * Name the group a skill belongs to, putting every skill the user made or imported under their own group.
 * @param {import('./skills.js').Skill} skill
 * @returns {string}
 */
function groupOf (skill) {
  return skill.source === 'builtin' && skill.group ? skill.group : 'mine';
}

/**
 * Build a pinned skill button.
 * @param {import('./skills.js').Skill} skill
 * @param {boolean} suggested
 * @returns {HTMLButtonElement}
 */
function buildPreset (skill, suggested) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = suggested ? 'preset is-suggested' : 'preset';
  button.dataset.preset = skill.id;
  button.title = suggested ? `/${skill.slash} · ${t('preset.suggested')}` : `/${skill.slash}`;
  button.textContent = skillLabel(skill);
  button.disabled = Boolean(state.activeRequest);

  return button;
}

/**
 * Build a group toggle that opens its skills below the row.
 * @param {string} group
 * @param {number} count
 * @returns {HTMLButtonElement}
 */
function buildGroupToggle (group, count) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'preset-group';
  button.dataset.group = group;
  button.setAttribute('aria-expanded', String(group === openGroup));
  button.setAttribute('aria-controls', TRAY_ID);
  const label = document.createElement('span');
  label.textContent = t(`presetGroup.${group}`);
  const badge = document.createElement('span');
  badge.className = 'preset-count';
  badge.textContent = String(count);
  button.append(label, badge);
  button.insertAdjacentHTML('beforeend', CHEVRON_ICON);

  return button;
}

/**
 * Build one skill of an open group, with its run button and its pin toggle.
 * @param {import('./skills.js').Skill} skill
 * @param {boolean} suggested
 * @returns {HTMLElement}
 */
function buildItem (skill, suggested) {
  const pinned = isPinned(skill);
  const label = skillLabel(skill);
  const item = document.createElement('span');
  item.className = 'preset-item';
  item.classList.toggle('is-pinned', pinned);
  item.classList.toggle('is-suggested', suggested);
  const run = document.createElement('button');
  run.type = 'button';
  run.className = 'preset-run';
  run.dataset.preset = skill.id;
  run.title = `/${skill.slash}`;
  run.textContent = label;
  run.disabled = Boolean(state.activeRequest);
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'preset-pin';
  pin.dataset.pin = skill.id;
  pin.setAttribute('aria-pressed', String(pinned));
  pin.setAttribute('aria-label', t(pinned ? 'preset.unpinLabel' : 'preset.pinLabel', { label }));
  pin.title = t(pinned ? 'preset.unpin' : 'preset.pin');
  pin.innerHTML = PIN_ICON;
  item.append(run, pin);

  return item;
}

/**
 * Lay the skills of the open group out in two staggered rows, the wider one on top so the set opens like a cone.
 * @param {Array<import('./skills.js').Skill>} skills
 * @param {string | null} suggested
 * @returns {HTMLElement}
 */
function buildTray (skills, suggested) {
  const tray = document.createElement('div');
  tray.className = 'preset-tray';
  tray.id = TRAY_ID;
  tray.setAttribute('role', 'group');
  tray.setAttribute('aria-label', t(`presetGroup.${openGroup}`));
  const split = Math.ceil(skills.length / 2);
  for (const [index, row] of [skills.slice(0, split), skills.slice(split)].entries()) {
    if (row.length === 0) {
      continue;
    }
    const line = document.createElement('div');
    line.className = index === 0 ? 'preset-row is-wide' : 'preset-row';
    line.append(...row.map((skill) => buildItem(skill, skill.id === suggested)));
    tray.append(line);
  }

  return tray;
}

/**
 * Return a selector that finds the same control again after the row is rebuilt.
 * @param {Element | null} element
 * @returns {string}
 */
function focusKey (element) {
  if (!element || !presetNav.contains(element)) {
    return '';
  }
  const attribute = ['data-group', 'data-pin', 'data-preset'].find((name) => element.hasAttribute(name));

  return attribute ? `.${element.classList[0]}[${attribute}="${element.getAttribute(attribute)}"]` : '';
}

/**
 * Measure how far each item of the tray sits from the group toggle it grows out of.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 * @returns {Array<{ item: HTMLElement, from: string }>}
 */
function offsetsFrom (tray, toggle) {
  const origin = toggle.getBoundingClientRect();
  const items = [...tray.querySelectorAll('.preset-item')].map((item) => {
    const box = item.getBoundingClientRect();
    const dx = origin.left + origin.width / 2 - (box.left + box.width / 2);
    const dy = origin.top + origin.height / 2 - (box.top + box.height / 2);

    return { item, distance: Math.hypot(dx, dy), from: `translate(${dx}px, ${dy}px) scale(0.3)` };
  });

  return items.sort((a, b) => a.distance - b.distance);
}

/**
 * Float the tray above its group toggle, flare its top row into a cone, and keep it inside the panel.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 */
function placeTray (tray, toggle) {
  const nav = presetNav.getBoundingClientRect();
  const [wide, narrow] = tray.querySelectorAll('.preset-row');
  if (wide && narrow && wide.children.length > 1) {
    const items = [...wide.children].reduce((sum, item) => sum + item.offsetWidth, 0);
    const flared = (narrow.offsetWidth + CONE_FLARE_PX - items) / (wide.children.length - 1);
    const roomy = (nav.width - 16 - items) / (wide.children.length - 1);
    wide.style.columnGap = `${Math.max(Math.min(flared, roomy), 18)}px`;
  }
  const anchor = toggle.getBoundingClientRect();
  const centre = anchor.left + anchor.width / 2 - nav.left;
  const left = Math.min(Math.max(centre - tray.offsetWidth / 2, 8), nav.width - tray.offsetWidth - 8);
  tray.style.left = `${Math.max(left, 8)}px`;
  tray.style.bottom = `${nav.bottom - anchor.top + 8}px`;
}

/**
 * Tell whether the reader asked the system for less motion.
 * @returns {boolean}
 */
function reducedMotion () {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Fan the tray's items out of their group toggle, nearest first.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 */
function fanOut (tray, toggle) {
  if (reducedMotion()) {
    return;
  }
  for (const [rank, { item, from }] of offsetsFrom(tray, toggle).entries()) {
    item.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: 360, delay: rank * 35, easing: FAN_EASING, fill: 'backwards' });
  }
}

/**
 * Fold the tray's items back into their group toggle.
 * @param {HTMLElement} tray
 * @param {HTMLElement} toggle
 * @returns {Promise<void>}
 */
async function foldIn (tray, toggle) {
  if (reducedMotion()) {
    return;
  }
  const animations = offsetsFrom(tray, toggle).map(({ item, from }) => item.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: from }], { duration: 170, easing: FOLD_EASING, fill: 'forwards' }));
  await Promise.all(animations.map((animation) => animation.finished)).catch(() => {});
}

/**
 * Show the pinned skills, the group toggles, and the open group's skills above the thread.
 * @param {{ animate?: boolean }} [options]
 */
export function renderPresets ({ animate = false } = {}) {
  const focused = focusKey(document.activeElement);
  const suggested = suggestedSkill(state.pageTab?.url, state.roles);
  const enabled = state.skills.filter((skill) => skill.enabled);
  const pinned = [...enabled.filter((skill) => skill.id === suggested), ...enabled.filter((skill) => skill.id !== suggested && isPinned(skill))];
  const shown = [...(state.roles ?? []).map((role) => ROLE_GROUPS[role]), 'mine'];
  const groups = GROUPS.filter((group) => shown.includes(group)).sort((a, b) => shown.indexOf(a) - shown.indexOf(b))
    .map((group) => ({ group, skills: enabled.filter((skill) => groupOf(skill) === group) }))
    .filter(({ skills }) => skills.length > 0);
  if (!groups.some(({ group }) => group === openGroup)) {
    openGroup = '';
  }

  const rows = [];
  if (pinned.length > 0) {
    const pins = document.createElement('div');
    pins.className = 'preset-pins';
    pins.append(...pinned.map((skill) => buildPreset(skill, skill.id === suggested)));
    rows.push(pins);
  }
  const toggles = document.createElement('div');
  toggles.className = 'preset-groups';
  toggles.setAttribute('role', 'group');
  toggles.setAttribute('aria-label', t('presetGroups.aria'));
  toggles.append(...groups.map(({ group, skills }) => buildGroupToggle(group, skills.length)));
  rows.push(toggles);
  const open = groups.find(({ group }) => group === openGroup);
  if (open) {
    rows.push(buildTray(open.skills, suggested));
  }
  presetNav.replaceChildren(...rows);
  presetNav.hidden = enabled.length === 0;
  if (focused) {
    presetNav.querySelector(focused)?.focus();
  }
  if (open) {
    const tray = presetNav.querySelector('.preset-tray');
    const toggle = toggles.querySelector(`[data-group="${openGroup}"]`);
    placeTray(tray, toggle);
    if (animate) {
      fanOut(tray, toggle);
    }
  }
}

/**
 * Open a group, or fold it away when it is already open.
 * @param {string} group
 * @returns {Promise<void>}
 */
async function toggleGroup (group) {
  const turn = ++motion;
  const tray = presetNav.querySelector('.preset-tray');
  if (tray) {
    await foldIn(tray, presetNav.querySelector(`.preset-group[data-group="${openGroup}"]`));
    if (turn !== motion) {
      return;
    }
  }
  openGroup = openGroup === group ? '' : group;
  renderPresets({ animate: true });
}

/**
 * Pin a skill to the top row or take it off, and keep the choice.
 * @param {string} id
 * @returns {Promise<void>}
 */
async function togglePin (id) {
  const skill = state.skills.find((item) => item.id === id);
  if (!skill) {
    return;
  }
  const pinned = !isPinned(skill);
  state.skillPins = { ...state.skillPins, [id]: pinned };
  renderPresets();
  const added = pinned && presetNav.querySelector(`.preset[data-preset="${id}"]`);
  if (added && !reducedMotion()) {
    added.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: FAN_EASING });
  }
  await chrome.storage.local.set({ skillPins: state.skillPins });
}

/**
 * Wire the quick skills: run a skill, open a group, pin a skill, and close the open group with Escape or a click outside.
 * @param {(skill: import('./skills.js').Skill) => void} run
 */
export function installPresets (run) {
  presetNav.addEventListener('click', (event) => {
    const runner = event.target.closest('.preset, .preset-run');
    const toggle = event.target.closest('.preset-group');
    const pin = event.target.closest('.preset-pin');
    const skill = runner && state.skills.find((item) => item.id === runner.dataset.preset);
    if (skill && !state.activeRequest) {
      openGroup = '';
      renderPresets();
      run(skill);
    } else if (toggle) {
      toggleGroup(toggle.dataset.group);
    } else if (pin) {
      togglePin(pin.dataset.pin);
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (openGroup && !presetNav.contains(event.target)) {
      toggleGroup(openGroup);
    }
  });
  presetNav.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openGroup) {
      event.preventDefault();
      const group = openGroup;
      toggleGroup(group).then(() => presetNav.querySelector(`.preset-group[data-group="${group}"]`)?.focus());
    }
  });
}
