import { createDropdown } from './dropdown.js';
import { isMissingHost, listLocalSkills, readLocalSkills } from './llm.js';
import { buildDragHandle, makeSortable } from './sortable.js';
import { t } from './i18n.js';
import { linkDisclosure, setDisclosure } from './options-disclosure.js';
import { exportSkills, nameFromSource, parseSkillFile } from './skill-import.js';
import { builtinSkill, isEditedBuiltin, SKILL_NEEDS, skillLabel, toProfile, toSlash } from './skills.js';

/**
 * Rewrite a GitHub file page URL to its raw content URL.
 * @param {string} url
 * @returns {string}
 */
function toRawUrl (url) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(url.trim());

  return match ? `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}` : url.trim();
}

/**
 * Return a value not yet in a set by appending -2, -3 and so on.
 * @param {string} base
 * @param {Set<string>} taken
 * @returns {string}
 */
function uniqueName (base, taken) {
  let candidate = base;
  for (let suffix = 2; taken.has(candidate); suffix++) {
    candidate = `${base}-${suffix}`;
  }

  return candidate;
}

/**
 * Mount the skill list editor: rows, per-skill editor, add, import and export.
 * @param {{ root: HTMLElement, onChange: () => void, onStatus: (text: string) => void, getTasks: () => Array<{ id: string, label: string }> }} params
 * @returns {{ getSkills: () => Array<import('./skills.js').Skill>, setSkills: (skills: Array<import('./skills.js').Skill>) => void, retargetTask: (from: string, to: string) => void, refresh: () => void, validate: () => string }}
 */
export function mountSkillManager ({ root, onChange, onStatus, getTasks }) {
  const list = root.querySelector('#skill-list');
  const fileInput = root.querySelector('#skill-file');
  const urlInput = root.querySelector('#skill-url');
  const openEditors = new Set();
  let skills = [];

  const find = (id) => skills.find((skill) => skill.id === id);

  const changed = () => {
    onChange();
  };

  const buildField = (caption, control) => {
    const field = document.createElement(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement ? 'label' : 'div');
    field.className = 'field';
    field.append(caption, control);

    return field;
  };

  const buildInput = (field, value, placeholder = '') => {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.placeholder = placeholder;
    input.dataset.skillField = field;
    input.autocomplete = 'off';
    input.spellcheck = false;

    return input;
  };

  const metaLine = (skill) => `/${skill.slash} · ${t(`needs.${skill.needs}`)} · ${t(`source.${skill.source}`)}`;

  const buildEditor = (skill) => {
    const body = document.createElement('div');
    body.className = 'provider-body skill-body';
    body.hidden = !openEditors.has(skill.id);
    const instruction = document.createElement('textarea');
    instruction.rows = 10;
    instruction.value = skill.instruction;
    instruction.placeholder = t('options.instructionPlaceholder');
    instruction.dataset.skillField = 'instruction';
    instruction.spellcheck = false;
    const shippedLabel = skill.labelKey ? t(skill.labelKey) : '';
    body.append(
      buildField(t('options.fieldSkillLabel'), buildInput('label', skill.label, shippedLabel || t('options.newSkill'))),
      buildField(t('options.fieldSlash'), buildInput('slash', skill.slash, 'my-skill')),
      buildField(t('options.fieldNeeds'), createDropdown({
        options: SKILL_NEEDS.map((value) => ({ value, label: t(`needs.${value}`) })),
        value: skill.needs,
        label: t('options.fieldNeeds'),
        dataset: { skillField: 'needs' },
      })),
      buildField(t('options.fieldProfile'), createDropdown({
        options: getTasks().map((task) => ({ value: task.id, label: task.label || t('options.newTask') })),
        value: skill.profile,
        label: t('options.fieldProfile'),
        dataset: { skillField: 'profile' },
      })),
      buildField(t('options.fieldInstruction'), instruction),
    );

    return body;
  };

  const render = () => {
    list.replaceChildren(...skills.map((skill, index) => {
      const item = document.createElement('li');
      item.className = 'skill';
      item.dataset.id = skill.id;
      const row = document.createElement('div');
      row.className = 'provider-row';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = skill.enabled;
      toggle.dataset.skillField = 'enabled';
      toggle.setAttribute('aria-label', t('options.skillShow', { name: skillLabel(skill) }));
      const name = document.createElement('div');
      name.className = 'provider-name';
      name.innerHTML = '<strong></strong><span></span>';
      name.querySelector('strong').textContent = skillLabel(skill);
      name.querySelector('span').textContent = metaLine(skill);
      row.append(buildDragHandle(index, t('options.reorder', { name: skillLabel(skill) })), toggle, name);

      const builtin = skill.source === 'builtin';
      const buttons = [
        ['edit', openEditors.has(skill.id) ? t('options.collapse') : t('options.edit'), '', false],
        builtin ? ['restore', t('options.skillRestore'), '', !isEditedBuiltin(skill)] : ['remove', t('options.remove'), '', false],
      ];
      for (const [action, text, title, disabled] of buttons) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.skillAction = action;
        button.textContent = text;
        button.disabled = disabled;
        if (title) {
          button.title = title;
        }
        if (action === 'remove') {
          button.className = 'danger';
        }
        row.append(button);
      }
      item.append(row, buildEditor(skill));
      linkDisclosure(row.querySelector('[data-skill-action="edit"]'), item.querySelector('.skill-body'), name.querySelector('strong'));

      return item;
    }));
  };

  const refreshRow = (item, skill) => {
    item.querySelector('.provider-name strong').textContent = skillLabel(skill);
    item.querySelector('.provider-name span').textContent = metaLine(skill);
    const restore = item.querySelector('[data-skill-action="restore"]');
    if (restore) {
      restore.disabled = !isEditedBuiltin(skill);
    }
  };

  const addDrafts = (drafts, source) => {
    const ids = new Set(skills.map((skill) => skill.id));
    const slashes = new Set(skills.map((skill) => skill.slash));
    let added = 0;
    for (const draft of drafts) {
      const shipped = draft.source === 'builtin' && builtinSkill(draft.id);
      if (shipped) {
        Object.assign(find(draft.id), Object.fromEntries(['label', 'slash', 'instruction', 'needs', 'profile'].filter((field) => draft[field] !== undefined).map((field) => [field, draft[field]])));
        openEditors.add(draft.id);
        added++;
        continue;
      }
      const base = toSlash(String(draft.slash || draft.id || draft.label || '')) || 'skill';
      const id = uniqueName(toSlash(String(draft.id || base)) || base, ids);
      const slash = uniqueName(base, slashes);
      ids.add(id);
      slashes.add(slash);
      skills.push({
        id,
        label: String(draft.label || id),
        slash,
        instruction: String(draft.instruction),
        needs: SKILL_NEEDS.includes(draft.needs) ? draft.needs : 'page',
        profile: getTasks().some((task) => task.id === draft.profile) ? toProfile(draft.profile) : 'chat',
        enabled: true,
        source,
      });
      openEditors.add(id);
      added++;
    }

    return added;
  };

  const importTexts = (files) => {
    let added = 0;
    let emptySource = null;
    try {
      for (const { text, source } of files) {
        const drafts = parseSkillFile(text, source);
        if (drafts.length === 0) {
          emptySource = source;
          break;
        }
        added += addDrafts(drafts, 'imported');
      }
    } finally {
      if (added > 0) {
        render();
        changed();
      }
    }
    if (emptySource !== null) {
      onStatus(t('options.importNone', { name: nameFromSource(emptySource) || emptySource }));

      return;
    }
    onStatus(t('options.imported', { n: added }));
    list.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  list.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-skill-action]');
    if (!button) {
      return;
    }
    const item = button.closest('.skill');
    const id = item.dataset.id;
    const index = skills.findIndex((skill) => skill.id === id);
    const action = button.dataset.skillAction;
    if (action === 'edit') {
      if (!openEditors.delete(id)) {
        openEditors.add(id);
      }
      setDisclosure(button, item.querySelector('.skill-body'), openEditors.has(id));
    } else if (action === 'restore') {
      skills[index] = { ...builtinSkill(id), enabled: skills[index].enabled };
      render();
      changed();
    } else if (action === 'remove') {
      if (!confirm(t('options.skillRemoveConfirm', { name: skillLabel(skills[index]) }))) {
        return;
      }
      skills.splice(index, 1);
      openEditors.delete(id);
      render();
      changed();
    }
  });

  makeSortable(list, {
    itemSelector: '.skill',
    onMove: (from, to) => {
      const [moved] = skills.splice(from, 1);
      skills.splice(to, 0, moved);
      render();
      changed();
    },
  });

  list.addEventListener('input', (event) => {
    const field = event.target.dataset?.skillField;
    const item = event.target.closest('.skill');
    if (!field || !item) {
      return;
    }
    const skill = find(item.dataset.id);
    if (field === 'enabled') {
      skill.enabled = event.target.checked;
    } else if (field === 'instruction') {
      skill.instruction = event.target.value;
    } else if (field === 'slash') {
      skill.slash = toSlash(event.target.value);
    } else {
      skill[field] = field === 'label' ? event.target.value : event.target.value.trim();
    }
    refreshRow(item, skill);
    changed();
  });

  root.querySelector('#add-skill').addEventListener('click', () => {
    addDrafts([{ id: 'skill', label: t('options.newSkill'), slash: 'skill', instruction: '', needs: 'page', profile: 'chat' }], 'user');
    render();
    changed();
    list.querySelector(`[data-id="${skills.at(-1).id}"] [data-skill-field="label"]`)?.select();
  });

  root.querySelector('#import-skill-file').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    importTexts(await Promise.all([...fileInput.files].map(async (file) => ({ text: await file.text(), source: file.name }))));
    fileInput.value = '';
  });

  urlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      root.querySelector('#import-skill-url').click();
    }
  });

  root.querySelector('#import-skill-url').addEventListener('click', async () => {
    const url = toRawUrl(urlInput.value);
    if (!/^https?:\/\/\S+$/.test(url)) {
      urlInput.focus();

      return;
    }
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      importTexts([{ text: await response.text(), source: url }]);
      urlInput.value = '';
    } catch (error) {
      onStatus(t('options.importFailed', { url, error: error.message }));
    }
  });

  const dialog = root.querySelector('#local-skills');
  const localList = root.querySelector('#local-skill-list');
  const localSearch = root.querySelector('#local-skill-search');
  const localImport = root.querySelector('#local-skill-import');
  const localCount = root.querySelector('#local-skill-count');
  let localSkills = [];
  const picked = new Set();

  const renderLocal = () => {
    const needle = localSearch.value.trim().toLowerCase();
    const known = new Set(skills.map((skill) => skill.slash));
    const shown = localSkills.filter((item) => !needle || `${item.name} ${item.description}`.toLowerCase().includes(needle));
    const rows = [];
    let group = '';
    for (const item of shown) {
      if (item.source !== group) {
        group = item.source;
        const heading = document.createElement('div');
        heading.className = 'local-group';
        heading.textContent = group;
        rows.push(heading);
      }
      const row = document.createElement('label');
      row.className = known.has(toSlash(item.name)) ? 'local-item is-added' : 'local-item';
      row.innerHTML = '<input type="checkbox"><span><strong></strong><small></small></span>';
      const box = row.querySelector('input');
      box.checked = picked.has(item.path);
      box.dataset.path = item.path;
      row.querySelector('strong').textContent = item.name;
      row.querySelector('small').textContent = item.description;
      rows.push(row);
    }
    if (rows.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = t('options.noLocalSkills');
      rows.push(empty);
    }
    localList.replaceChildren(...rows);
    localCount.textContent = t('options.localCount', { n: shown.length });
    localImport.disabled = picked.size === 0;
    localImport.textContent = t('options.importPicked', { n: picked.size });
  };

  root.querySelector('#pick-local-skills').addEventListener('click', async () => {
    try {
      localSkills = await listLocalSkills();
    } catch (error) {
      onStatus(isMissingHost(error) ? t('options.localNeedsHost') : error.message);

      return;
    }
    picked.clear();
    localSearch.value = '';
    renderLocal();
    dialog.showModal();
    localSearch.focus();
  });
  localSearch.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
    }
  });
  localSearch.addEventListener('input', (event) => {
    event.stopPropagation();
    renderLocal();
  });
  localList.addEventListener('change', (event) => {
    const path = event.target.dataset.path;
    if (event.target.checked) {
      picked.add(path);
    } else {
      picked.delete(path);
    }
    localImport.disabled = picked.size === 0;
    localImport.textContent = t('options.importPicked', { n: picked.size });
  });
  localList.addEventListener('input', (event) => event.stopPropagation());
  root.querySelector('#local-skill-cancel').addEventListener('click', () => dialog.close());
  localImport.addEventListener('click', async () => {
    localImport.disabled = true;
    try {
      const paths = [...picked];
      const texts = await readLocalSkills(paths);
      dialog.close();
      importTexts(paths.map((source, index) => ({ text: texts[index], source })));
    } catch (error) {
      localCount.textContent = error.message;
      localImport.disabled = false;
    }
  });

  root.querySelector('#export-skills').addEventListener('click', () => {
    const link = document.createElement('a');
    // A data URL, because Firefox refuses a blob URL made in settings framed inside the in-page panel.
    link.href = `data:application/json;charset=utf-8,${encodeURIComponent(exportSkills(skills))}`;
    link.download = 'margin-skills.json';
    link.click();
  });

  return {
    getSkills: () => skills,
    setSkills: (next) => {
      skills = structuredClone(next);
      render();
    },
    retargetTask: (from, to) => {
      for (const skill of skills.filter((item) => item.profile === from)) {
        skill.profile = to;
      }
      render();
    },
    refresh: () => render(),
    validate: () => {
      const empty = skills.find((skill) => !skill.instruction.trim());
      if (empty) {
        return t('options.needInstruction', { name: skillLabel(empty) });
      }
      const seen = new Set();
      const duplicate = skills.find((skill) => !skill.slash || (seen.has(skill.slash) || !seen.add(skill.slash)));

      return duplicate ? t(duplicate.slash ? 'options.duplicateSlash' : 'options.needSlash', { slash: duplicate.slash, name: skillLabel(duplicate) }) : '';
    },
  };
}
