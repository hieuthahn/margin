import { t } from './i18n.js';
import { isTaskId } from './settings.js';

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
 *   enabled: boolean,
 *   source: 'builtin' | 'user' | 'imported',
 * }} Skill
 */

const SUMMARY_INSTRUCTION = [
  'Summarize this material for a reader who wants its argument and its useful details without opening it.',
  'Principles:',
  '- Lead with the point. Prefer signal over coverage: keep what changes the reader\'s understanding or actions, and drop intros, filler, repetition and sponsor reads.',
  '- Keep nuance, trade-offs and concrete details exactly as the source gives them: numbers with their units, command and product names, example prompts, the steps of a method.',
  '- Group ideas by theme. Never retell the source in the order it runs, and never paraphrase it line by line.',
  '- Fit the shape to the material: a tutorial keeps its steps, a technical discussion its argument and trade-offs, a review its verdict and criteria, an opinion piece its claims and the reasons given.',
  '- Separate what the author claims from what the material actually shows or demonstrates.',
  '- Write short, natural sentences in the answer language and keep standard English technical terms.',
  'Output, in this order, leaving out any part that would be empty or thin:',
  'Write every heading in the answer language. The English names below only say what each part holds; in Vietnamese they read Ý chính, Các ý chính, Áp dụng được ngay and Lưu ý.',
  '1. One line with the title in bold and its author or channel, like **Title** by Author.',
  '2. **Main takeaway**: a paragraph of 3 to 4 sentences stating the central claim and why it holds.',
  '3. **Key points**: 3 to 6 themes, each under a numbered ### heading like "### 1. Theme", holding 2 to 5 bullets with the concrete details.',
  '4. **Practical takeaways**: up to 5 actions the reader can apply right away, only when the material supports them.',
  '5. **Caveats**: only when they change how far the conclusion holds, such as claims made without evidence, sponsored segments or self-promotion, and downsides the material leaves out.',
  'For a video transcript, whose lines start with a [m:ss] timestamp: attach a timestamp only to the 4 to 8 points that matter most, at the end of the sentence, copied in its [m:ss] form with the brackets from the transcript line where the point is made. Never invent, round or estimate a timestamp; leave a point without one when unsure.',
  'Draw a mermaid diagram only when the material describes a real process, pipeline or structure of 4 or more steps or parts. Add no TL;DR line, no checklist and no section just to fill this template.',
].join('\n');

const REQUIREMENTS_INSTRUCTION = [
  'Extract the client requirements from this material as a brief a developer can estimate from and read in one pass.',
  'Start with an overview:',
  '- **Goal**: one sentence naming the business goal and the target users.',
  '- A mermaid `flowchart TD` of the main user journey or system parts, at most 10 nodes.',
  '- **Scope**: one line counting the requirements, like "8 Must · 4 Should · 2 Could".',
  'Then these sections, skipping any the material does not cover:',
  '1. **Functional requirements**: a table with columns ID | Priority | Requirement. IDs run F1, F2, and so on. Priority is [Must], [Should] or [Could]. Each requirement is one testable sentence under 20 words.',
  '2. **Non-functional requirements**: the same table with IDs N1, N2, covering performance, security, SEO, accessibility and platforms.',
  '3. **Content and integrations** (CMS, payment, auth, third-party services), **Constraints** (budget, deadline, tech stack, brand) and **Deliverables**, as short bullets.',
  '4. **Open questions for the client**: at most 7, numbered, the ones that change the estimate most first.',
  'End with **Sources**: one line per ID with a short quoted fragment of the source sentence in italics. Mark any requirement the material does not state with "(inferred)" after its text.',
].join('\n');

const DESIGN_INSTRUCTION = [
  'Reverse-engineer the design system of this website from the computed-style data and the screenshot, and deliver it as a DESIGN.md file (google-labs-code/design.md spec, version alpha).',
  'Answer in two parts:',
  '1. An overview a designer grasps at a glance: one sentence on the visual style; a **Palette** table (Token | Value | Use) with every distinct key color in the data, including link, accent, border and state colors, every value in `inline code` like `#1A1C1E`; a **Type scale** table (Level | Font | Size / Weight) with 4 to 6 levels; and one line each for the main radius and spacing steps.',
  '2. The complete DESIGN.md inside one fenced block that opens with ````markdown and closes with ```` (four backticks). Put no other fenced block before it.',
  'DESIGN.md rules:',
  '- Start with YAML front matter between two lines containing only ---. Keys: version: alpha, name, description, colors, typography, rounded, spacing, components.',
  '- colors: must include primary. Use semantic names such as primary, on-primary, secondary, tertiary, neutral, surface, surface-container, on-surface, on-surface-variant, outline, error. Quote every hex value, for example primary: "#1A1C1E".',
  '- typography: 9 to 15 levels named like display-lg, headline-md, title-sm, body-md, body-sm, label-md, code-md. Each has fontFamily, fontSize, fontWeight (number), lineHeight and letterSpacing when known. Dimensions use px, em or rem only.',
  '- rounded: a scale such as sm, md, lg, full, in px only (full is 9999px, never 50%). spacing: a scale such as xs, sm, md, lg, xl, plus gutter or margin when inferable.',
  '- components: entries such as button-primary, button-primary-hover, button-secondary, input-field, card, chip, nav-item, link. Use only these properties: backgroundColor, textColor, typography, rounded, padding, size, height, width. Use token references like "{colors.primary}", "{typography.label-md}", "{rounded.md}" whenever a matching token exists, and reference most color tokens from at least one component.',
  '- Every reference must point to a token you defined: before writing "{colors.success}", add success to colors.',
  '- Every component textColor and backgroundColor pair must pass WCAG AA contrast (4.5:1).',
  '- After the front matter, write ## sections in exactly this order, skipping only those the data cannot support: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Components, Do\'s and Don\'ts. Name each color descriptively and give its hex value in Colors.',
  '- Write the DESIGN.md prose in English so coding agents can use it; the overview in part 1 follows the answer language.',
  '- Use only values present in the computed-style data or clearly visible in the screenshot, preferring CSS custom property values. Never invent brand colors.',
].join('\n');

const TASKS_INSTRUCTION = [
  'Break the work this material describes (an issue, pull request, spec or ticket) into tasks a developer can pick up today.',
  '1. **Goal**: one sentence on what is true once every task is done.',
  '2. **Tasks**: a checklist ("- [ ] ...") in the order to do them. Each task is one verb-first sentence under 15 words, then its size: [S] under 2 hours, [M] about half a day, [L] a day or more. Name files, endpoints or components only when the material names them, in `inline code`.',
  '   Tasks are work to build or change. Put every decision and unanswered question under Risks and open questions instead; when they block the work, add one first task to settle them with whoever owns the answer.',
  '3. **Tests**: up to 5 checks that prove the work is done, as a checklist. Each names an action and the result to see, like "Export at 2x: the PNG is twice as wide as at 1x".',
  '4. **Risks and open questions**: at most 5, the ones that change the estimate most first.',
  'Mark "(inferred)" only on a task the material neither asks for nor implies, such as docs or a refactor you add; a step that carries out what the material asks is not inferred. Split an [L] task into smaller ones when the material gives enough detail.',
].join('\n');

/** @type {ReadonlyArray<Skill>} */
export const BUILTIN_SKILLS = Object.freeze([
  { id: 'summary', label: '', labelKey: 'task.summary', slash: 'summary', instruction: SUMMARY_INSTRUCTION, needs: 'page', profile: 'summary', enabled: true, source: 'builtin' },
  { id: 'requirements', label: '', labelKey: 'task.requirements', slash: 'requirements', instruction: REQUIREMENTS_INSTRUCTION, needs: 'page', profile: 'requirements', enabled: true, source: 'builtin' },
  { id: 'design', label: '', labelKey: 'task.design', slash: 'design', instruction: DESIGN_INSTRUCTION, needs: 'design', profile: 'design', enabled: true, source: 'builtin' },
  { id: 'tasks', label: '', labelKey: 'task.tasks', slash: 'tasks', instruction: TASKS_INSTRUCTION, needs: 'page', profile: 'requirements', enabled: true, source: 'builtin' },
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
 * Turn any text into a slash command: lowercase letters, digits and hyphens.
 * @param {string} text
 * @returns {string}
 */
export function toSlash (text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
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
