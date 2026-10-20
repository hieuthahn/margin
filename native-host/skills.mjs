import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

export const SKILL_ROOTS = [
  { source: 'Claude Code', dir: join(homedir(), '.claude', 'skills') },
  { source: 'Codex', dir: join(homedir(), '.codex', 'skills') },
  { source: 'Agent Skills', dir: join(homedir(), '.agents', 'skills') },
];

export const MAX_SKILL_BYTES = 200_000;

/**
 * Read the name and description lines of a SKILL.md front matter.
 * @param {string} text
 * @returns {{ name: string, description: string }}
 */
export function skillHeader (text) {
  const lines = (/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '').split(/\r?\n/);
  const field = (key) => {
    const index = lines.findIndex((line) => line.startsWith(`${key}:`));
    const value = index === -1 ? '' : lines[index].slice(key.length + 1).trim();
    if (!/^[|>][-+]?$/.test(value)) {
      return value.replace(/^(["'])(.*)\1$/, '$2');
    }
    const block = [];
    for (const line of lines.slice(index + 1)) {
      if (line.trim() && !/^\s/.test(line)) {
        break;
      }
      block.push(line.trim());
    }

    return block.join(value.startsWith('|') ? '\n' : ' ').trim();
  };

  return { name: field('name'), description: field('description') };
}

/**
 * List the SKILL.md files that local AI CLIs keep in their skill folders.
 * @returns {Array<{ source: string, path: string, folder: string, name: string, description: string }>}
 */
export function listLocalSkills () {
  return SKILL_ROOTS.flatMap(({ source, dir }) => {
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      return [];
    }

    return entries.flatMap((folder) => {
      const path = join(dir, folder, 'SKILL.md');
      try {
        if (!safeTarget(realpathSync(path)) || statSync(path).size > MAX_SKILL_BYTES) {
          return [];
        }
        const header = skillHeader(readFileSync(path, 'utf8'));

        return [{ source, path, folder, name: header.name || folder, description: header.description.slice(0, 300) }];
      } catch {
        return [];
      }
    });
  });
}

const SECRET_DIRS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.config/gcloud', 'Library/Keychains'];

/**
 * Tell whether a skill's real file sits in the home folder and outside its secret stores, since skill folders are often symlinks.
 * @param {string} real
 * @returns {boolean}
 */
function safeTarget (real) {
  const home = realpathSync(homedir());

  return real.startsWith(`${home}/`) && !SECRET_DIRS.some((dir) => real.startsWith(`${join(home, dir)}/`));
}

/**
 * Read one SKILL.md, refusing any path outside the known skill folders.
 * @param {string} path
 * @returns {string}
 */
export function readLocalSkill (path) {
  const resolved = resolve(path);
  const inRoot = basename(resolved) === 'SKILL.md' && SKILL_ROOTS.some(({ dir }) => dirname(dirname(resolved)) === dir);
  const real = inRoot ? realpathSync(resolved) : '';
  if (!inRoot || basename(real) !== 'SKILL.md' || !safeTarget(real) || statSync(real).size > MAX_SKILL_BYTES) {
    throw new Error('Skill path is outside the skill folders');
  }

  return readFileSync(real, 'utf8');
}
