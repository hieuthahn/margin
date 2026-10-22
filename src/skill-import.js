import { compactSkills, SKILL_NEEDS, toProfile, toSlash } from './skills.js';

export const EXPORT_FORMAT = 'margin-skills';
const LEGACY_EXPORT_FORMAT = 'crest-skills';

/**
 * Strip matching quotes around a YAML scalar.
 * @param {string} value
 * @returns {string}
 */
function unquote (value) {
  const trimmed = value.trim();

  return /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
}

/**
 * Read the flat keys and one level of nested maps from YAML front matter, enough for SKILL.md.
 * @param {string} yaml
 * @returns {Record<string, string | Record<string, string>>}
 */
function parseFrontMatter (yaml) {
  const result = {};
  let parent = null;
  let block = null;
  for (const line of yaml.split(/\r?\n/)) {
    if (block && (!line.trim() || /^\s/.test(line))) {
      block.lines.push(line.trim());
      block.target[block.key] = block.lines.join(block.folded ? ' ' : '\n').trim();
      continue;
    }
    block = null;
    const nested = /^\s+([\w-]+):\s*(.*)$/.exec(line);
    const top = /^([\w-]+):\s*(.*)$/.exec(line);
    if (top) {
      const [, key, value] = top;
      parent = value.trim() === '' ? key : null;
      result[key] = parent ? {} : unquote(value);
      if (/^[|>][-+]?$/.test(value.trim())) {
        block = { target: result, key, lines: [], folded: value.trim().startsWith('>') };
        result[key] = '';
      }
    } else if (nested && parent) {
      result[parent][nested[1]] = unquote(nested[2]);
    }
  }

  return result;
}

/**
 * Turn an agentskills.io SKILL.md file into a skill draft.
 * @param {string} text
 * @returns {Partial<import('./skills.js').Skill> | null}
 */
export function parseSkillMd (text) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) {
    return null;
  }
  const meta = parseFrontMatter(match[1]);
  const extra = typeof meta.metadata === 'object' ? meta.metadata : {};
  const name = toSlash(String(meta.name ?? ''));
  const body = match[2].trim();
  if (!name || !body) {
    return null;
  }

  return {
    id: name,
    label: extra.label || name,
    slash: extra.slash || name,
    instruction: body,
    needs: SKILL_NEEDS.includes(extra.needs) ? extra.needs : 'page',
    profile: toProfile(extra.profile),
  };
}

/**
 * Turn a Fabric pattern system.md into a skill draft, dropping the trailing INPUT section the page replaces.
 * @param {string} text
 * @param {string} name
 * @returns {Partial<import('./skills.js').Skill> | null}
 */
export function parseFabric (text, name) {
  if (!/^#\s*(IDENTITY|STEPS|OUTPUT INSTRUCTIONS)\b/m.test(text)) {
    return null;
  }
  const instruction = text.replace(/\n#\s*INPUT\b[\s\S]*$/, '').trim();
  const label = name ? name.replaceAll('_', ' ') : 'fabric pattern';
  const slash = toSlash(label);

  return { id: slash, label, slash, instruction, needs: 'page', profile: 'chat' };
}

/**
 * Read skills from a Margin export file, including files from before the rename.
 * @param {string} text
 * @returns {Array<Partial<import('./skills.js').Skill>> | null}
 */
export function parseSkillJson (text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const list = Array.isArray(parsed) ? parsed : [EXPORT_FORMAT, LEGACY_EXPORT_FORMAT].includes(parsed?.format) ? parsed.skills : null;

  return Array.isArray(list) ? list.filter((skill) => skill && typeof skill.instruction === 'string' && skill.instruction.trim()) : null;
}

/**
 * Guess a skill name from a file name or URL, using the folder for files named SKILL.md or system.md.
 * @param {string} source
 * @returns {string}
 */
export function nameFromSource (source) {
  const parts = source.split(/[?#]/)[0].split('/').filter(Boolean);
  const file = parts.at(-1) ?? '';
  const generic = /^(skill|system|readme)\.md$/i.test(file);

  return generic ? parts.at(-2) ?? '' : file.replace(/\.(md|txt|json)$/i, '');
}

/**
 * Parse one imported file in any supported format.
 * @param {string} text
 * @param {string} source
 * @returns {Array<Partial<import('./skills.js').Skill>>}
 */
export function parseSkillFile (text, source) {
  const fromJson = parseSkillJson(text);
  if (fromJson) {
    return fromJson;
  }
  const skill = parseSkillMd(text) ?? parseFabric(text, nameFromSource(source));
  if (skill) {
    return [skill];
  }
  const instruction = text.trim();
  const name = nameFromSource(source) || 'skill';

  return instruction ? [{ id: toSlash(name) || 'skill', label: name, slash: toSlash(name), instruction, needs: 'page', profile: 'chat' }] : [];
}

/**
 * Serialize user-made and edited skills for sharing, without any provider settings or keys.
 * @param {Array<import('./skills.js').Skill>} skills
 * @returns {string}
 */
export function exportSkills (skills) {
  const shared = compactSkills(skills)
    .filter((skill) => skill.source !== 'builtin' || Object.keys(skill).some((key) => !['id', 'source', 'enabled'].includes(key)))
    .map(({ enabled, ...skill }) => skill);

  return JSON.stringify({ format: EXPORT_FORMAT, version: 1, skills: shared }, null, 2);
}
