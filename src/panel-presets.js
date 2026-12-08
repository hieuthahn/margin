import { t } from './i18n.js';
import { foldText as fold, skillLabel } from './skills.js';
import { suggestedSkill } from './page-suggestions.js';
import { presetNav } from './panel-dom.js';
import { isOnboardingLocked } from './panel-session.js';
import { state } from './panel-state.js';
import { foldAway, placeTray, popIn } from './panel-tray.js';
import { skillIcon } from './skill-icons.js';

const GROUPS = Object.freeze(['read', 'dev', 'analyst', 'design', 'freelance', 'mine']);
const ROLE_GROUPS = Object.freeze({ general: 'read', developer: 'dev', analyst: 'analyst', designer: 'design', freelancer: 'freelance' });
const DEFAULT_PINS = Object.freeze(['summary', 'requirements', 'design', 'tasks']);
const TRAY_ID = 'preset-tray';
const SHORT_LIST = 6;
const RECENT_MAX = 5;

let pickerOpen = false;
let showAll = false;
let recent = [];

/**
 * Read which skills the user pinned or unpinned; skills left out keep their default.
 * @returns {Promise<Record<string, boolean>>}
 */
export async function loadPins () {
  const { skillPins } = await chrome.storage.local.get('skillPins');

  return skillPins ?? {};
}

/**
 * Tell whether a skill may stand on the row: the first four built-ins and the user's own skills start pinned.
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
 * Build the skill button on the row.
 * @param {import('./skills.js').Skill} skill
 * @param {boolean} suggested
 * @returns {HTMLButtonElement}
 */
function buildPreset (skill, suggested) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.preset = skill.id;

  return fillPreset(button, skill, suggested);
}

/**
 * Bring the skill button's label, hint and state up to date in place.
 * @param {HTMLButtonElement} button
 * @param {import('./skills.js').Skill} skill
 * @param {boolean} suggested
 * @returns {HTMLButtonElement}
 */
function fillPreset (button, skill, suggested) {
  button.className = suggested ? 'preset is-suggested' : 'preset';
  button.title = suggested ? `/${skill.slash} · ${t('preset.suggested')}` : `/${skill.slash}`;
  button.textContent = skillLabel(skill);
  button.disabled = Boolean(state.activeRequest) || isOnboardingLocked();

  return button;
}

/**
 * Build the button that opens the skill list, showing the slash key it stands for.
 * @returns {HTMLButtonElement}
 */
function buildOpener () {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'preset-open';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', TRAY_ID);
  const [before, after] = t('presetPicker.open').split('/');
  const key = document.createElement('kbd');
  key.textContent = '/';
  button.append(before, key, after ?? '');

  return button;
}

/**
 * Build one row of the list.
 * @param {import('./skills.js').Skill} skill
 * @param {boolean} suggested
 * @returns {HTMLButtonElement}
 */
function buildRun (skill, suggested) {
  const run = document.createElement('button');
  run.type = 'button';
  run.className = suggested ? 'preset-run is-suggested' : 'preset-run';
  run.dataset.preset = skill.id;
  run.title = `${skillLabel(skill)} · /${skill.slash}`;
  run.innerHTML = `<span class="preset-icon">${skillIcon(skill)}</span><span class="preset-label"></span><span class="preset-slash"></span>`;
  run.querySelector('.preset-label').textContent = skillLabel(skill);
  run.querySelector('.preset-slash').textContent = `/${skill.slash}`;
  run.disabled = Boolean(state.activeRequest);

  return run;
}

/**
 * Build the list popover with its search field.
 * @returns {HTMLElement}
 */
function buildPicker () {
  const tray = document.createElement('div');
  tray.className = 'preset-tray';
  tray.id = TRAY_ID;
  tray.setAttribute('role', 'dialog');
  tray.setAttribute('aria-label', t('presetPicker.title'));
  const search = document.createElement('input');
  search.className = 'preset-search';
  search.type = 'search';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.placeholder = t('presetPicker.search');
  search.setAttribute('aria-label', t('presetPicker.search'));
  const list = document.createElement('div');
  list.className = 'preset-list';
  tray.append(search, list);

  return tray;
}

/**
 * Pick the few skills a closed-up list leads with: the suggestion, the recent ones, then the pinned ones, minus the row's.
 * @param {Array<import('./skills.js').Skill>} enabled
 * @param {string | null} suggested
 * @param {string | undefined} leadId
 * @returns {Array<import('./skills.js').Skill>}
 */
function shortList (enabled, suggested, leadId) {
  const byId = (id) => enabled.find((skill) => skill.id === id);
  const picks = [byId(suggested), ...recent.map(byId), ...enabled.filter(isPinned)].filter((skill) => skill && skill.id !== leadId);

  return [...new Set(picks)].slice(0, SHORT_LIST);
}

/**
 * Build a labelled group of skill rows, showing the label as a heading on grouped lists.
 * @param {string} label
 * @param {Array<import('./skills.js').Skill>} skills
 * @param {string | null} suggested
 * @param {boolean} heading
 * @returns {HTMLElement}
 */
function buildSection (label, skills, suggested, heading) {
  const section = document.createElement('div');
  section.className = heading ? 'preset-section' : 'preset-section is-short';
  section.setAttribute('role', 'group');
  section.setAttribute('aria-label', label);
  if (heading) {
    const title = document.createElement('div');
    title.className = 'preset-tray-heading';
    title.setAttribute('aria-hidden', 'true');
    title.textContent = label;
    section.append(title);
  }
  section.append(...skills.map((skill) => buildRun(skill, skill.id === suggested)));

  return section;
}

/**
 * Build the row that opens every skill, with how many there are.
 * @param {number} count
 * @returns {HTMLButtonElement}
 */
function buildMore (count) {
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'preset-more';
  more.innerHTML = '<span></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  more.firstElementChild.textContent = t('presetPicker.all', { count });

  return more;
}

/**
 * Fill the list: a short pick until the user searches or asks for all, else every matching skill by group.
 * @param {HTMLElement} tray
 * @param {Array<{ group: string, skills: Array<import('./skills.js').Skill> }>} groups
 * @param {string | null} suggested
 * @param {Array<import('./skills.js').Skill>} enabled
 * @param {string | undefined} leadId
 */
function renderList (tray, groups, suggested, enabled, leadId) {
  const needle = fold(tray.querySelector('.preset-search').value.trim().replace(/^\//, ''));
  const total = groups.reduce((sum, { skills }) => sum + skills.length, 0);
  const short = needle || showAll || total <= SHORT_LIST ? [] : shortList(enabled, suggested, leadId);
  const key = JSON.stringify([needle, suggested, short.map((skill) => skill.id), groups.map(({ group, skills }) => [group, skills.map((skill) => `${skill.id}:${skillLabel(skill)}:${skill.slash}`)])]);
  const list = tray.querySelector('.preset-list');
  if (list.dataset.key === key) {
    for (const run of list.querySelectorAll('.preset-run')) {
      run.disabled = Boolean(state.activeRequest);
    }

    return;
  }
  list.dataset.key = key;
  if (short.length > 0) {
    list.replaceChildren(buildSection(t('presetPicker.quick'), short, suggested, false), buildMore(total));

    return;
  }
  const sections = groups.map(({ group, skills }) => ({ group, hits: skills.filter((skill) => !needle || fold(`${skillLabel(skill)} ${skill.slash}`).includes(needle)) }))
    .filter(({ hits }) => hits.length > 0)
    .map(({ group, hits }) => buildSection(t(`presetGroup.${group}`), hits, suggested, true));
  if (sections.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'preset-empty';
    empty.textContent = t('presetPicker.empty');
    sections.push(empty);
  }
  list.replaceChildren(...sections);
}

/**
 * Return the list on screen that is not folding away.
 * @returns {HTMLElement | null}
 */
function liveTray () {
  return presetNav.querySelector('.preset-tray:not(.is-leaving)');
}

/**
 * Group the list: every skill of the user's fields and their own, then only the pinned skills of other fields.
 * @param {Array<import('./skills.js').Skill>} enabled
 * @returns {Array<{ group: string, skills: Array<import('./skills.js').Skill> }>}
 */
function listGroups (enabled) {
  const shown = [...new Set([...(state.roles ?? []).map((role) => ROLE_GROUPS[role]).filter(Boolean), 'mine'])];
  const others = GROUPS.filter((group) => !shown.includes(group));

  return [...shown, ...others]
    .map((group) => ({ group, skills: enabled.filter((skill) => groupOf(skill) === group && (shown.includes(group) || isPinned(skill))) }))
    .filter(({ skills }) => skills.length > 0);
}

/**
 * Show the row's skill and opener, and the open list above them.
 * @param {{ animate?: boolean }} [options]
 */
export function renderPresets ({ animate = false } = {}) {
  const suggested = suggestedSkill(state.pageTab?.url, state.roles);
  const enabled = state.skills.filter((skill) => skill.enabled);
  const lead = enabled.find((skill) => skill.id === suggested) ?? enabled.find(isPinned);
  const groups = listGroups(enabled);
  const locked = isOnboardingLocked();
  pickerOpen &&= !locked && groups.length > 0;

  const chipFocused = presetNav.querySelector('.preset') === document.activeElement;
  let row = presetNav.querySelector(':scope > .preset-row');
  if (!row) {
    row = document.createElement('div');
    row.className = 'preset-row';
    row.append(buildOpener());
    presetNav.append(row);
  }
  const opener = row.querySelector('.preset-open');
  const shown = row.querySelector('.preset');
  if (shown && shown.dataset.preset === lead?.id) {
    fillPreset(shown, lead, lead.id === suggested);
  } else {
    shown?.remove();
    if (lead) {
      opener.before(buildPreset(lead, lead.id === suggested));
    }
    if (chipFocused) {
      row.querySelector('.preset')?.focus();
    }
  }
  opener.disabled = locked;
  opener.hidden = groups.length === 0;
  opener.setAttribute('aria-expanded', String(pickerOpen));
  presetNav.hidden = enabled.length === 0;
  presetNav.inert = locked;
  presetNav.classList.toggle('is-inert', locked);

  let tray = liveTray();
  if (!pickerOpen) {
    tray?.remove();

    return;
  }
  if (!tray) {
    tray = buildPicker();
    presetNav.append(tray);
  }
  renderList(tray, groups, suggested, enabled, lead?.id);
  placeTray(tray, opener, presetNav);
  if (animate) {
    popIn(tray);
  }
}

/**
 * Open the list with its search focused, or fold it away and hand focus back to the opener.
 * @param {boolean} open
 * @param {{ refocus?: boolean }} [options]
 * @returns {Promise<void>}
 */
async function setPicker (open, { refocus = false } = {}) {
  if (open === pickerOpen) {
    return;
  }
  pickerOpen = open;
  if (open) {
    showAll = false;
    renderPresets({ animate: true });
    liveTray()?.querySelector('.preset-search').focus();

    return;
  }
  const leaving = liveTray();
  presetNav.querySelector('.preset-open')?.setAttribute('aria-expanded', 'false');
  if (refocus) {
    presetNav.querySelector('.preset-open')?.focus();
  }
  if (leaving) {
    await foldAway(leaving);
  }
}

/**
 * Move focus between the search and the rows with the arrow keys, wrapping at either end.
 * @param {KeyboardEvent} event
 * @param {HTMLElement} tray
 */
function moveFocus (event, tray) {
  const runs = [...tray.querySelectorAll('.preset-run:not(:disabled), .preset-more')];
  if (runs.length === 0) {
    return;
  }
  event.preventDefault();
  const at = runs.indexOf(event.target);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  runs[at < 0 ? (step > 0 ? 0 : runs.length - 1) : (at + step + runs.length) % runs.length].focus();
}

/**
 * Put a skill first among the recent ones, over what any panel saved last.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function noteRecent (id) {
  const { skillRecent } = await chrome.storage.local.get('skillRecent');
  recent = [id, ...(Array.isArray(skillRecent) ? skillRecent : recent).filter((item) => item !== id)].slice(0, RECENT_MAX);
  await chrome.storage.local.set({ skillRecent: recent });
}

/**
 * Wire the quick skills: run a skill, open and search the list, and close it with Escape or a click outside.
 * @param {(skill: import('./skills.js').Skill) => void} run
 */
export function installPresets (run) {
  presetNav.addEventListener('click', (event) => {
    if (isOnboardingLocked()) {
      return;
    }
    const runner = event.target.closest('.preset, .preset-run');
    const skill = runner && state.skills.find((item) => item.id === runner.dataset.preset);
    if (skill && !state.activeRequest) {
      setPicker(false);
      run(skill);
    } else if (event.target.closest('.preset-more')) {
      showAll = true;
      renderPresets();
      liveTray()?.querySelector('.preset-run')?.focus();
    } else if (event.target.closest('.preset-open')) {
      setPicker(!pickerOpen);
    }
  });
  presetNav.addEventListener('input', (event) => {
    if (event.target.matches('.preset-search')) {
      renderPresets();
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (pickerOpen && !presetNav.contains(event.target)) {
      setPicker(false);
    }
  });
  presetNav.addEventListener('keydown', (event) => {
    const tray = event.target.closest('.preset-tray');
    if (tray && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      moveFocus(event, tray);
    } else if (tray && event.key === 'Enter' && !event.isComposing && event.target.matches('.preset-search')) {
      event.preventDefault();
      tray.querySelector('.preset-run:not(:disabled)')?.click();
    } else if (event.key === 'Escape' && pickerOpen) {
      event.preventDefault();
      event.stopPropagation();
      setPicker(false, { refocus: true });
    }
  });
  presetNav.addEventListener('focusout', (event) => {
    if (pickerOpen && event.relatedTarget && !presetNav.contains(event.relatedTarget)) {
      setPicker(false);
    }
  });
  chrome.storage.local.get('skillRecent').then(({ skillRecent }) => {
    recent = Array.isArray(skillRecent) ? skillRecent : [];
  });
  new ResizeObserver(() => {
    const tray = liveTray();
    if (tray) {
      placeTray(tray, presetNav.querySelector('.preset-open'), presetNav);
    }
  }).observe(presetNav);
}
