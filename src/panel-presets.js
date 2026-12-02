import { t } from './i18n.js';
import { skillLabel } from './skills.js';
import { suggestedSkill } from './page-suggestions.js';
import { presetNav } from './panel-dom.js';
import { isOnboardingLocked } from './panel-session.js';
import { state } from './panel-state.js';
import { buildTray, foldAway, placeTray, popIn, reducedMotion } from './panel-tray.js';
import { skillIcon } from './skill-icons.js';

const GROUPS = Object.freeze(['read', 'dev', 'analyst', 'design', 'freelance', 'mine']);
const ROLE_GROUPS = Object.freeze({ general: 'read', developer: 'dev', analyst: 'analyst', designer: 'design', freelancer: 'freelance' });
const DEFAULT_PINS = Object.freeze(['summary', 'requirements', 'design', 'tasks']);
const PIN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
const CHEVRON_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const POP_EASING = 'cubic-bezier(0.34, 1.36, 0.64, 1)';
const TRAY_ID = 'preset-tray';

let openGroup = '';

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
  button.disabled = Boolean(state.activeRequest) || isOnboardingLocked();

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
  button.disabled = isOnboardingLocked();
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
  run.title = `${label} · /${skill.slash}`;
  run.innerHTML = `<span class="preset-icon">${skillIcon(skill)}</span><span class="preset-label"></span>`;
  run.lastElementChild.textContent = label;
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
 * Return the row of the nav with the given class, creating it in its place the first time.
 * @param {string} className
 * @returns {HTMLElement}
 */
function navRow (className) {
  let row = presetNav.querySelector(`:scope > .${className}`);
  if (!row) {
    row = document.createElement('div');
    row.className = className;
    if (className === 'preset-groups') {
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', t('presetGroups.aria'));
    }
    presetNav.append(row);
  }

  return row;
}

/**
 * Return the tray on screen that is not folding away.
 * @returns {HTMLElement | null}
 */
function liveTray () {
  return presetNav.querySelector('.preset-tray:not(.is-leaving)');
}

/**
 * Bring an open tray's items up to date without rebuilding it, so a refresh never restarts its animation.
 * @param {HTMLElement} tray
 * @param {Array<import('./skills.js').Skill>} skills
 * @param {string | null} suggested
 */
function syncTray (tray, skills, suggested) {
  for (const skill of skills) {
    const fresh = buildItem(skill, skill.id === suggested);
    const item = tray.querySelector(`.preset-run[data-preset="${skill.id}"]`)?.closest('.preset-item');
    item.className = fresh.className;
    item.firstElementChild.disabled = fresh.firstElementChild.disabled;
    for (const name of ['aria-pressed', 'aria-label', 'title']) {
      item.lastElementChild.setAttribute(name, fresh.lastElementChild.getAttribute(name));
    }
  }
}

/**
 * Show the open group's tray, keeping the one on screen when it still holds the same skills.
 * @param {{ group: string, skills: Array<import('./skills.js').Skill> } | undefined} open
 * @param {string | null} suggested
 * @param {boolean} animate
 */
function renderTray (open, suggested, animate) {
  const current = liveTray();
  const same = current && open && current.dataset.group === open.group && current.dataset.ids === open.skills.map((skill) => skill.id).join();
  if (same) {
    syncTray(current, open.skills, suggested);
  } else {
    current?.remove();
  }
  if (!open) {
    return;
  }
  const toggle = presetNav.querySelector(`.preset-group[data-group="${open.group}"]`);
  const tray = same ? current : buildTray({ id: TRAY_ID, label: t(`presetGroup.${open.group}`), group: open.group, items: open.skills.map((skill) => buildItem(skill, skill.id === suggested)) });
  tray.dataset.ids = open.skills.map((skill) => skill.id).join();
  if (!same) {
    presetNav.append(tray);
  }
  placeTray(tray, toggle, presetNav);
  if (animate && !same) {
    popIn(tray);
  }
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
  const locked = isOnboardingLocked();
  if (locked || !groups.some(({ group }) => group === openGroup)) {
    openGroup = '';
  }

  const pins = navRow('preset-pins');
  pins.replaceChildren(...pinned.map((skill) => buildPreset(skill, skill.id === suggested)));
  pins.hidden = pinned.length === 0;
  navRow('preset-groups').replaceChildren(...groups.map(({ group, skills }) => buildGroupToggle(group, skills.length)));
  presetNav.hidden = enabled.length === 0;
  presetNav.inert = locked;
  presetNav.classList.toggle('is-inert', locked);
  if (focused) {
    presetNav.querySelector(focused)?.focus();
  }
  renderTray(groups.find(({ group }) => group === openGroup), suggested, animate);
}

/**
 * Open a group, fold it away when it is already open, or swap one open group for another at once.
 * @param {string} group
 * @param {boolean} [fromKeyboard] moves focus into the opened set
 * @returns {Promise<void>}
 */
async function toggleGroup (group, fromKeyboard = false) {
  const leaving = liveTray();
  openGroup = openGroup === group ? '' : group;
  if (leaving && openGroup) {
    leaving.remove();
  }
  const closing = leaving && !openGroup ? foldAway(leaving) : Promise.resolve();
  for (const toggle of presetNav.querySelectorAll('.preset-group')) {
    toggle.setAttribute('aria-expanded', String(toggle.dataset.group === openGroup));
  }
  if (openGroup) {
    renderPresets({ animate: true });
    if (fromKeyboard) {
      liveTray()?.querySelector('.preset-run')?.focus();
    }
  }
  await closing;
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
    added.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: POP_EASING });
  }
  await chrome.storage.local.set({ skillPins: state.skillPins });
}

/**
 * Wire the quick skills: run a skill, open a group, pin a skill, and close the open group with Escape or a click outside.
 * @param {(skill: import('./skills.js').Skill) => void} run
 */
export function installPresets (run) {
  presetNav.addEventListener('click', (event) => {
    if (isOnboardingLocked()) {
      return;
    }
    const runner = event.target.closest('.preset, .preset-run');
    const toggle = event.target.closest('.preset-group');
    const pin = event.target.closest('.preset-pin');
    const skill = runner && state.skills.find((item) => item.id === runner.dataset.preset);
    if (skill && !state.activeRequest) {
      openGroup = '';
      renderPresets();
      run(skill);
    } else if (toggle) {
      toggleGroup(toggle.dataset.group, event.detail === 0);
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
    const tray = event.target.closest('.preset-tray');
    if (tray && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const runs = [...tray.querySelectorAll('.preset-run')];
      const at = runs.indexOf(event.target.closest('.preset-item')?.querySelector('.preset-run'));
      runs[(at + (event.key === 'ArrowDown' ? 1 : -1) + runs.length) % runs.length]?.focus();
    } else if (event.key === 'Escape' && openGroup) {
      event.preventDefault();
      const group = openGroup;
      presetNav.querySelector(`.preset-group[data-group="${group}"]`)?.focus();
      toggleGroup(group);
    }
  });
  new ResizeObserver(() => {
    const tray = liveTray();
    if (tray) {
      placeTray(tray, presetNav.querySelector(`.preset-group[data-group="${tray.dataset.group}"]`), presetNav);
    }
  }).observe(presetNav);
}
