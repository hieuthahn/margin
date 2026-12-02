import { crestPreset, findToolProblem } from './browser-tools.js';
import { t } from './i18n.js';
import { linkDisclosure, setDisclosure } from './options-disclosure.js';

const LIST_FIELDS = Object.freeze(['readTools', 'actionTools', 'blockedTools']);

/**
 * Mount the browser tool editor: one row per MCP server the CLI providers may start.
 * @param {{ root: HTMLElement, onChange: () => void }} params
 * @returns {{ getTools: () => Array<import('./browser-tools.js').BrowserTool>, setTools: (tools: Array<import('./browser-tools.js').BrowserTool>) => void, validate: () => string }}
 */
export function mountToolManager ({ root, onChange }) {
  const list = root.querySelector('#tool-list');
  const openEditors = new Set();
  let tools = [];

  const find = (id) => tools.find((tool) => tool.id === id);
  const metaLine = (tool) => [tool.command, ...tool.args].join(' ') || t('options.toolNoCommand');

  const buildField = (caption, control, wide = false, helper = '') => {
    const field = document.createElement('label');
    field.className = wide ? 'field wide' : 'field';
    field.append(caption, control);
    if (helper) {
      const note = document.createElement('small');
      note.className = 'field-helper';
      note.textContent = helper;
      field.append(note);
    }

    return field;
  };

  const buildInput = (field, value, placeholder = '') => {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.placeholder = placeholder;
    input.dataset.toolField = field;
    input.autocomplete = 'off';
    input.spellcheck = false;

    return input;
  };

  const buildArea = (field, value, rows, placeholder = '') => {
    const area = document.createElement('textarea');
    area.rows = rows;
    area.value = value;
    area.placeholder = placeholder;
    area.dataset.toolField = field;
    area.spellcheck = false;

    return area;
  };

  const render = () => {
    list.replaceChildren(...tools.map((tool) => {
      const item = document.createElement('li');
      item.className = 'tool';
      item.dataset.id = tool.id;
      const row = document.createElement('div');
      row.className = 'provider-row';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = tool.enabled;
      toggle.dataset.toolField = 'enabled';
      toggle.setAttribute('aria-label', t('options.enable', { name: tool.label || tool.name }));
      const name = document.createElement('div');
      name.className = 'provider-name';
      name.innerHTML = '<strong></strong><span></span>';
      name.querySelector('strong').textContent = tool.label || tool.name;
      name.querySelector('span').textContent = metaLine(tool);
      row.append(toggle, name);
      const buttons = [
        ['edit', openEditors.has(tool.id) ? t('options.collapse') : t('options.edit')],
        ...tool.preset ? [['restore', t('options.skillRestore')]] : [],
        ['remove', t('options.remove')],
      ];
      for (const [action, text] of buttons) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.toolAction = action;
        button.textContent = text;
        if (action === 'remove') {
          button.className = 'danger';
        }
        row.append(button);
      }

      const body = document.createElement('div');
      body.className = 'provider-body tool-body';
      body.hidden = !openEditors.has(tool.id);
      body.append(
        buildField(t('options.fieldName'), buildInput('label', tool.label, 'Chrome DevTools')),
        buildField(t('options.toolServerName'), buildInput('name', tool.name, 'devtools'), false, t('options.toolServerNameHelp')),
        buildField(t('options.toolCommand'), buildInput('command', tool.command, 'npx'), true),
        buildField(t('options.toolArgs'), buildArea('args', tool.args.join('\n'), 3, 'chrome-devtools-mcp@latest'), true),
        buildField(t('options.toolRead'), buildInput('readTools', tool.readTools.join(', '), t('options.toolAll'))),
        buildField(t('options.toolAction'), buildInput('actionTools', tool.actionTools.join(', ')), false, t('options.toolActionHelp')),
        buildField(t('options.toolBlocked'), buildInput('blockedTools', tool.blockedTools.join(', ')), true),
        buildField(t('options.toolInstructions'), buildArea('instructions', tool.instructions, 5, t('options.toolInstructionsPlaceholder')), true),
      );
      item.append(row, body);
      linkDisclosure(row.querySelector('[data-tool-action="edit"]'), body, name.querySelector('strong'));

      return item;
    }));
  };

  list.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-tool-action]');
    if (!button) {
      return;
    }
    const item = button.closest('.tool');
    const id = item.dataset.id;
    const index = tools.findIndex((tool) => tool.id === id);
    const action = button.dataset.toolAction;
    if (action === 'edit') {
      if (!openEditors.delete(id)) {
        openEditors.add(id);
      }
      setDisclosure(button, item.querySelector('.tool-body'), openEditors.has(id));
    } else if (action === 'restore') {
      tools[index] = { ...crestPreset(), enabled: tools[index].enabled };
      render();
      onChange();
    } else if (action === 'remove') {
      if (!confirm(t('options.toolRemoveConfirm', { name: tools[index].label || tools[index].name }))) {
        return;
      }
      tools.splice(index, 1);
      openEditors.delete(id);
      render();
      onChange();
    }
  });

  list.addEventListener('input', (event) => {
    const field = event.target.dataset?.toolField;
    const item = event.target.closest('.tool');
    if (!field || !item) {
      return;
    }
    event.stopPropagation();
    const tool = find(item.dataset.id);
    const { value } = event.target;
    if (field === 'enabled') {
      tool.enabled = event.target.checked;
    } else if (field === 'args') {
      tool.args = value.split('\n').map((line) => line.trim()).filter(Boolean);
    } else if (LIST_FIELDS.includes(field)) {
      tool[field] = value.split(/[,\s]+/).filter(Boolean);
    } else if (field === 'name') {
      tool.name = value.trim().toLowerCase();
    } else {
      tool[field] = field === 'instructions' ? value : value.trim();
    }
    item.querySelector('.provider-name strong').textContent = tool.label || tool.name;
    item.querySelector('.provider-name span').textContent = metaLine(tool);
    onChange();
  });

  root.querySelector('#add-tool').addEventListener('click', () => {
    const id = `tool-${Date.now().toString(36)}`;
    tools.push({ id, name: '', label: '', command: '', args: [], readTools: [], actionTools: [], blockedTools: [], instructions: '', enabled: true });
    openEditors.add(id);
    render();
    onChange();
    list.querySelector(`[data-id="${id}"] [data-tool-field="label"]`)?.focus();
  });

  return {
    getTools: () => tools,
    setTools: (next) => {
      tools = structuredClone(next);
      render();
    },
    validate: () => {
      const found = findToolProblem(tools.filter((tool) => tool.enabled || tool.name || tool.command));
      if (!found) {
        return '';
      }
      const name = found.tool.label || found.tool.name || t('options.toolUnnamed');

      return t(`options.toolProblem.${found.problem}`, { name, server: found.tool.name });
    },
  };
}
