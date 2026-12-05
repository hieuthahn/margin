import { t } from './i18n.js';
import { isTaskId } from './settings.js';
import { COMPETITORS_INSTRUCTION, MEETING_INSTRUCTION, REQUIREMENTS_INSTRUCTION, STORIES_INSTRUCTION } from './presets-analyst.js';
import { A11Y_INSTRUCTION, COPY_INSTRUCTION, DESIGN_INSTRUCTION, UX_AUDIT_INSTRUCTION } from './presets-design.js';
import { CHEATSHEET_INSTRUCTION, DEBUG_INSTRUCTION, REVIEW_INSTRUCTION, TASKS_INSTRUCTION } from './presets-dev.js';
import { ESTIMATE_INSTRUCTION, RED_FLAGS_INSTRUCTION, REPLY_INSTRUCTION } from './presets-freelance.js';
import { EXPLAIN_INSTRUCTION, FACTCHECK_INSTRUCTION, SUMMARY_INSTRUCTION } from './presets-read.js';

export const SKILL_NEEDS = Object.freeze(['page', 'page-screenshot', 'design']);
/**
 * Keep a skill's task when it can name one, so a custom task survives; anything else runs as chat.
 * @param {unknown} value
 * @returns {string}
 */
export function toProfile (value) {
  return isTaskId(value) ? value : 'chat';
}
const EDITABLE_FIELDS = Object.freeze(['label', 'slash', 'instruction', 'needs', 'profile']);

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   labelKey?: string,
 *   slash: string,
 *   instruction: string,
 *   needs: 'page' | 'page-screenshot' | 'design',
 *   profile: string,
 *   group?: string,
 *   enabled: boolean,
 *   source: 'builtin' | 'user' | 'imported',
 * }} Skill
 */

/** @type {ReadonlyArray<Skill>} */
export const BUILTIN_SKILLS = Object.freeze([
  { id: 'summary', label: '', labelKey: 'task.summary', slash: 'summary', instruction: SUMMARY_INSTRUCTION, needs: 'page', profile: 'summary', group: 'read', enabled: true, source: 'builtin' },
  { id: 'requirements', label: '', labelKey: 'task.requirements', slash: 'requirements', instruction: REQUIREMENTS_INSTRUCTION, needs: 'page', profile: 'requirements', group: 'analyst', enabled: true, source: 'builtin' },
  { id: 'design', label: '', labelKey: 'task.design', slash: 'design', instruction: DESIGN_INSTRUCTION, needs: 'design', profile: 'design', group: 'design', enabled: true, source: 'builtin' },
  { id: 'tasks', label: '', labelKey: 'task.tasks', slash: 'tasks', instruction: TASKS_INSTRUCTION, needs: 'page', profile: 'requirements', group: 'dev', enabled: true, source: 'builtin' },
  { id: 'explain', label: '', labelKey: 'task.explain', slash: 'explain', instruction: EXPLAIN_INSTRUCTION, needs: 'page', profile: 'summary', group: 'read', enabled: true, source: 'builtin' },
  { id: 'factcheck', label: '', labelKey: 'task.factcheck', slash: 'factcheck', instruction: FACTCHECK_INSTRUCTION, needs: 'page', profile: 'summary', group: 'read', enabled: true, source: 'builtin' },
  { id: 'review', label: '', labelKey: 'task.review', slash: 'review', instruction: REVIEW_INSTRUCTION, needs: 'page', profile: 'requirements', group: 'dev', enabled: true, source: 'builtin' },
  { id: 'debug', label: '', labelKey: 'task.debug', slash: 'debug', instruction: DEBUG_INSTRUCTION, needs: 'page', profile: 'requirements', group: 'dev', enabled: true, source: 'builtin' },
  { id: 'cheatsheet', label: '', labelKey: 'task.cheatsheet', slash: 'cheatsheet', instruction: CHEATSHEET_INSTRUCTION, needs: 'page', profile: 'summary', group: 'dev', enabled: true, source: 'builtin' },
  { id: 'stories', label: '', labelKey: 'task.stories', slash: 'stories', instruction: STORIES_INSTRUCTION, needs: 'page', profile: 'requirements', group: 'analyst', enabled: true, source: 'builtin' },
  { id: 'meeting', label: '', labelKey: 'task.meeting', slash: 'meeting', instruction: MEETING_INSTRUCTION, needs: 'page', profile: 'summary', group: 'analyst', enabled: true, source: 'builtin' },
  { id: 'competitors', label: '', labelKey: 'task.competitors', slash: 'competitors', instruction: COMPETITORS_INSTRUCTION, needs: 'page', profile: 'requirements', group: 'analyst', enabled: true, source: 'builtin' },
  { id: 'uxaudit', label: '', labelKey: 'task.uxaudit', slash: 'ux-audit', instruction: UX_AUDIT_INSTRUCTION, needs: 'page-screenshot', profile: 'design', group: 'design', enabled: true, source: 'builtin' },
  { id: 'copy', label: '', labelKey: 'task.copy', slash: 'copy', instruction: COPY_INSTRUCTION, needs: 'page', profile: 'summary', group: 'design', enabled: true, source: 'builtin' },
  { id: 'a11y', label: '', labelKey: 'task.a11y', slash: 'a11y', instruction: A11Y_INSTRUCTION, needs: 'page-screenshot', profile: 'design', group: 'design', enabled: true, source: 'builtin' },
  { id: 'estimate', label: '', labelKey: 'task.estimate', slash: 'estimate', instruction: ESTIMATE_INSTRUCTION, needs: 'page', profile: 'requirements', group: 'freelance', enabled: true, source: 'builtin' },
  { id: 'reply', label: '', labelKey: 'task.reply', slash: 'reply', instruction: REPLY_INSTRUCTION, needs: 'page', profile: 'chat', group: 'freelance', enabled: true, source: 'builtin' },
  { id: 'redflags', label: '', labelKey: 'task.redflags', slash: 'red-flags', instruction: RED_FLAGS_INSTRUCTION, needs: 'page', profile: 'requirements', group: 'freelance', enabled: true, source: 'builtin' },
].map(Object.freeze));

/**
 * Return the shipped version of a built-in skill.
 * @param {string} id
 * @returns {Skill | undefined}
 */
export function builtinSkill (id) {
  const skill = BUILTIN_SKILLS.find((item) => item.id === id);

  return skill && { ...skill };
}

/**
 * Return the label a skill shows, translating built-ins the user has not renamed.
 * @param {Skill} skill
 * @returns {string}
 */
export function skillLabel (skill) {
  return skill.label || (skill.labelKey ? t(skill.labelKey) : skill.id);
}

/**
 * Tell whether a built-in skill differs from its shipped version.
 * @param {Skill} skill
 * @returns {boolean}
 */
export function isEditedBuiltin (skill) {
  const shipped = BUILTIN_SKILLS.find((item) => item.id === skill.id);

  return Boolean(shipped) && EDITABLE_FIELDS.some((field) => skill[field] !== shipped[field]);
}

/**
 * Lowercase text and strip its marks, so "Đọc lỗi" becomes "doc loi".
 * @param {string} text
 * @returns {string}
 */
export function foldText (text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
}

/**
 * Turn any text into a slash command: lowercase letters, digits and hyphens.
 * @param {string} text
 * @returns {string}
 */
export function toSlash (text) {
  return foldText(text).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
}

/**
 * Fill missing or invalid fields of a stored or imported skill.
 * @param {Partial<Skill>} raw
 * @returns {Skill}
 */
function normalizeSkill (raw) {
  return {
    id: String(raw.id),
    label: String(raw.label ?? ''),
    slash: toSlash(String(raw.slash ?? '')) || toSlash(String(raw.label ?? raw.id)),
    instruction: String(raw.instruction ?? ''),
    needs: SKILL_NEEDS.includes(raw.needs) ? raw.needs : 'page',
    profile: toProfile(raw.profile),
    enabled: raw.enabled !== false,
    source: raw.source === 'imported' ? 'imported' : 'user',
  };
}

/**
 * Merge stored skills over the built-ins, keeping the stored order and appending built-ins added by an update.
 * @param {Array<Partial<Skill>> | undefined} stored
 * @returns {Array<Skill>}
 */
export function mergeSkills (stored) {
  const merged = (stored ?? []).flatMap((record) => {
    const shipped = builtinSkill(record.id);
    if (record.source === 'builtin' || shipped) {
      if (!shipped) {
        return [];
      }
      const overrides = Object.fromEntries(EDITABLE_FIELDS.filter((field) => record[field] !== undefined).map((field) => [field, record[field]]));

      return [{ ...shipped, ...overrides, enabled: record.enabled !== false }];
    }

    return record.id && record.instruction ? [normalizeSkill(record)] : [];
  });
  const seen = new Set(merged.map((skill) => skill.id));

  return [...merged, ...BUILTIN_SKILLS.filter((skill) => !seen.has(skill.id)).map((skill) => ({ ...skill }))];
}

/**
 * Shrink skills for storage: built-ins keep only the fields the user changed.
 * @param {Array<Skill>} skills
 * @returns {Array<Partial<Skill>>}
 */
export function compactSkills (skills) {
  return skills.map((skill) => {
    const shipped = BUILTIN_SKILLS.find((item) => item.id === skill.id);
    if (!shipped) {
      const { labelKey, ...rest } = skill;

      return rest;
    }
    const overrides = Object.fromEntries(EDITABLE_FIELDS.filter((field) => skill[field] !== shipped[field]).map((field) => [field, skill[field]]));

    return { id: skill.id, source: 'builtin', enabled: skill.enabled, ...overrides };
  });
}

/**
 * Load every skill, built-in and user-made, in display order.
 * @returns {Promise<Array<Skill>>}
 */
export async function loadSkills () {
  const { skills } = await chrome.storage.local.get('skills');

  return mergeSkills(skills);
}

/**
 * Persist skills, storing built-ins as overrides so updates to their shipped text still arrive.
 * @param {Array<Skill>} skills
 * @returns {Promise<void>}
 */
export async function saveSkills (skills) {
  await chrome.storage.local.set({ skills: compactSkills(skills) });
}

/**
 * Find the enabled skill a composer message calls with a leading slash, and the note typed after it.
 * @param {string} text
 * @param {Array<Skill>} skills
 * @returns {{ skill: Skill, note: string } | null}
 */
export function matchSlash (text, skills) {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  const skill = match && skills.find((item) => item.enabled && item.slash === match[1].toLowerCase());

  return skill ? { skill, note: (match[2] ?? '').trim() } : null;
}
