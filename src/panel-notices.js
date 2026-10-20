import { canSetShortcut, isMac, readShortcut, suggestedShortcut } from './shortcut.js';
import { EASE_DRAWER, emptyHint, roleAsk, shortcutNotice, TIPS_COLLAPSE_MS, TIPS_EXPAND_MS, tipsPill, toolTips } from './panel-dom.js';
import { t } from './i18n.js';
import { buildActionButton } from './panel-messages.js';
import { ROLES } from './prompts.js';
import { loadBrowserTools } from './browser-tools.js';
import { RECOMMENDED_TOOLS, TOOL_NEEDS } from './tool-recommendations.js';
import { state } from './panel-state.js';
import { followBottom } from './panel-session.js';

/**
 * Warn when the toggle shortcut is unassigned, and teach it until it fires once, since a browser may swallow the key.
 * @returns {Promise<void>}
 */
export async function renderShortcutNotice () {
  const { shortcut, usedAt, noticeHidden } = await readShortcut();
  const missing = !shortcut;
  shortcutNotice.hidden = noticeHidden || usedAt > 0 || (!missing && state.onboardingShown);
  shortcutNotice.classList.toggle('is-warning', missing);
  shortcutNotice.classList.toggle('is-compact', !missing);
  if (shortcutNotice.hidden) {
    shortcutNotice.replaceChildren();

    return;
  }
  const key = shortcut || suggestedShortcut();
  const title = document.createElement('strong');
  title.textContent = t(missing ? 'shortcut.missingTitle' : 'shortcut.tryTitle', { key });
  const body = document.createElement('p');
  body.textContent = t(missing ? 'shortcut.missingBody' : 'shortcut.tryBody', { key });
  body.hidden = !missing;
  shortcutNotice.title = missing ? '' : body.textContent;
  const steps = document.createElement('ol');
  steps.className = 'shortcut-steps';
  steps.hidden = !missing || canSetShortcut();
  steps.append(...['shortcut.step1', 'shortcut.step2', 'shortcut.step3'].map((step) => {
    const item = document.createElement('li');
    item.textContent = t(step, { example: isMac() ? '⌥⌘E' : 'Ctrl+Shift+E' });

    return item;
  }));
  const actions = document.createElement('div');
  actions.className = 'shortcut-actions';
  const change = buildActionButton('shortcut-change', '', { shortcutAction: 'change' });
  change.textContent = t(missing ? 'shortcut.set' : 'shortcut.change');
  const dismiss = buildActionButton('shortcut-dismiss', '', { shortcutAction: 'dismiss' });
  dismiss.textContent = t(missing ? 'shortcut.later' : 'shortcut.gotIt');
  actions.append(change, dismiss);
  shortcutNotice.replaceChildren(title, body, steps, actions);
}

/**
 * Remember that Margin answered once, so extras held back from the first open can appear.
 */
export function markFirstAnswer () {
  chrome.storage.local.get('firstAnswerAt').then(({ firstAnswerAt }) => {
    if (!firstAnswerAt) {
      chrome.storage.local.set({ firstAnswerAt: Date.now() });
    }
  });
}

/**
 * Ask once which role the user has, after the first answer and until they pick one here or in Settings.
 * @returns {Promise<void>}
 */
export async function renderRoleAsk () {
  const { role, firstAnswerAt } = await chrome.storage.local.get(['role', 'firstAnswerAt']);
  roleAsk.hidden = role !== undefined || !firstAnswerAt;
  if (roleAsk.hidden || roleAsk.childElementCount) {
    return;
  }
  const chips = document.createElement('div');
  chips.className = 'tips-needs role-chips';
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', t('roleAsk.title'));
  for (const item of ROLES) {
    const chip = buildActionButton('role-chip', '', { role: item.id, label: t(item.labelKey) });
    chip.setAttribute('aria-pressed', 'false');
    chip.append(Object.assign(document.createElement('span'), { textContent: t(item.labelKey) }));
    chips.append(chip);
  }
  roleAsk.append(
    Object.assign(document.createElement('p'), { className: 'role-ask-title', textContent: t('roleAsk.title') }),
    chips,
    Object.assign(buildActionButton('role-save', t('roleAsk.save'), { roleSave: '1' }), { disabled: true }),
    Object.assign(document.createElement('p'), { className: 'role-ask-hint', textContent: t('roleAsk.hint') }),
  );
}

/**
 * Fill the empty-chat tips: pick a need, see the tools that unlock it, add one in a click.
 * @returns {Promise<void>}
 */
export async function renderToolTips () {
  const [{ toolTipsHidden, firstAnswerAt }, tools] = await Promise.all([chrome.storage.local.get(['toolTipsHidden', 'firstAnswerAt']), loadBrowserTools()]);
  const collapsed = toolTipsHidden ?? !firstAnswerAt;
  toolTips.hidden = collapsed || state.onboardingShown;
  tipsPill.hidden = !collapsed || state.onboardingShown;
  if (toolTips.hidden) {
    return;
  }
  const added = new Set(tools.map((tool) => tool.name));
  const need = TOOL_NEEDS.find((item) => item.id === state.tipNeed) ?? TOOL_NEEDS[0];
  const title = document.createElement('p');
  title.className = 'tips-title';
  title.textContent = t('tips.title');
  const body = document.createElement('p');
  body.className = 'tips-body';
  body.textContent = t('tips.body');
  const needs = document.createElement('div');
  needs.className = 'tips-needs';
  needs.setAttribute('role', 'group');
  for (const item of TOOL_NEEDS) {
    const chip = buildActionButton('tips-need', '', { tipNeed: item.id });
    chip.dataset.label = t(`tips.need.${item.id}`);
    chip.append(Object.assign(document.createElement('span'), { textContent: chip.dataset.label }));
    chip.setAttribute('aria-pressed', String(item.id === need.id));
    needs.append(chip);
  }
  const cardsOf = (items) => items.map((item) => {
    const card = document.createElement('div');
    card.className = 'tips-tool';
    const text = document.createElement('div');
    text.className = 'tips-tool-text';
    const name = document.createElement('strong');
    const what = document.createElement('span');
    let action = null;
    if (item.tool) {
      const tool = RECOMMENDED_TOOLS[item.tool];
      name.textContent = tool.label;
      what.textContent = tool.command === 'npx' ? `${t(`tips.tool.${item.tool}`)} ${t('tips.npx')}` : t(`tips.tool.${item.tool}`);
      const isAdded = added.has(tool.name);
      action = buildActionButton('tips-add', '', { tipTool: item.tool });
      action.textContent = t(isAdded ? 'tips.added' : 'tips.add');
      action.disabled = isAdded;
    } else {
      name.textContent = t(`tips.feature.${item.feature}`);
      what.textContent = t(`tips.feature.${item.feature}Hint`);
      if (item.feature !== 'select') {
        action = buildActionButton('tips-add tips-try', '', { tipFeature: item.feature });
        action.textContent = t('tips.try');
      }
    }
    text.append(name, what);
    card.append(text, ...(action ? [action] : []));

    return card;
  });
  const panels = document.createElement('div');
  panels.className = 'tips-panels';
  panels.append(...TOOL_NEEDS.map((item) => {
    const panel = document.createElement('div');
    panel.className = 'tips-panel';
    panel.inert = item.id !== need.id;
    panel.append(...cardsOf(item.items));

    return panel;
  }));
  const hide = buildActionButton('tips-hide', '');
  hide.textContent = t('tips.hide');
  toolTips.replaceChildren(title, body, needs, panels, hide);
  if (state.expandTipsNext) {
    state.expandTipsNext = false;
    expandTips();
  }
}

/**
 * Measure how the tips card maps onto the pill docked at its top, for the collapse and expand motion.
 * @returns {{ origin: string, scale: string }}
 */
export function tipsDock () {
  tipsPill.hidden = false;
  tipsPill.classList.add('is-docking');
  const card = toolTips.getBoundingClientRect();
  const pill = tipsPill.getBoundingClientRect();

  return {
    origin: `${pill.left + pill.width / 2 - card.left}px ${pill.top + pill.height / 2 - card.top}px`,
    scale: `scale(${pill.width / card.width}, ${pill.height / card.height})`,
  };
}

/**
 * Keyframes that squeeze the card into the pill: flatten toward it first, then shrink into it.
 * @param {string} scale
 * @returns {Array<Keyframe>}
 */
export function genieFrames (scale) {
  return [
    { transform: 'none', opacity: 1 },
    { offset: 0.45, transform: 'scale(0.9, 0.38)', opacity: 0.85 },
    { transform: scale, opacity: 0 },
  ];
}

/**
 * Slide the empty state from where it stood to where it stands now, so a scroll clamp reads as motion.
 * @param {number} topBefore
 */
export function glideEmptyFrom (topBefore) {
  const shift = topBefore - emptyHint.getBoundingClientRect().top;
  if (Math.abs(shift) >= 1 && !reduceMotion()) {
    // The shift widens the thread's scroll area, so hold followBottom off until it settles.
    state.holdScrollUntil = performance.now() + TIPS_EXPAND_MS;
    emptyHint.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration: TIPS_EXPAND_MS, easing: EASE_DRAWER });
  }
}

/**
 * Pull the tips card into a small pill where it stood, then remember the choice.
 * @returns {Promise<void>}
 */
export async function collapseTips () {
  if (!reduceMotion()) {
    const { origin, scale } = tipsDock();
    toolTips.style.transformOrigin = origin;
    const card = toolTips.animate(genieFrames(scale), { duration: TIPS_COLLAPSE_MS, easing: EASE_DRAWER });
    tipsPill.animate([
      { opacity: 0, transform: 'scale(0.94)' },
      { opacity: 1, transform: 'scale(1.03)', offset: 0.55 },
      { opacity: 1, transform: 'scale(1)' },
    ], { duration: 220, delay: TIPS_COLLAPSE_MS * 0.45, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' });
    await card.finished.catch(() => {});
  }
  const topBefore = emptyHint.getBoundingClientRect().top;
  toolTips.hidden = true;
  toolTips.style.transformOrigin = '';
  tipsPill.classList.remove('is-docking');
  tipsPill.hidden = false;
  glideEmptyFrom(topBefore);
  await chrome.storage.local.set({ toolTipsHidden: true });
}

/**
 * Grow the tips card back out of the pill.
 * @returns {Promise<void>}
 */
export async function expandTips () {
  const dock = reduceMotion() ? null : tipsDock();
  followBottom();
  glideEmptyFrom(state.tipsAnchorTop ?? emptyHint.getBoundingClientRect().top);
  state.tipsAnchorTop = null;
  if (dock) {
    const { origin, scale } = dock;
    toolTips.style.transformOrigin = origin;
    tipsPill.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease', fill: 'forwards' });
    await toolTips.animate(genieFrames(scale).reverse(), { duration: TIPS_EXPAND_MS, easing: EASE_DRAWER }).finished.catch(() => {});
  }
  toolTips.style.transformOrigin = '';
  tipsPill.classList.remove('is-docking');
  tipsPill.getAnimations().forEach((animation) => animation.cancel());
  tipsPill.hidden = true;
}

/**
 * Tell whether the user asked the system for less motion.
 * @returns {boolean}
 */
export function reduceMotion () {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}
