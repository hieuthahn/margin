import { exposesSecret } from './secure-url.js';
import { findWebhookProblem } from './webhook-tools.js';
import { t } from './i18n.js';
import { linkDisclosure, setDisclosure } from './options-disclosure.js';

/**
 * Mount the webhook tool editor: one row per HTTP endpoint the API providers may call after the user approves.
 * @param {{ root: HTMLElement, onChange: () => void }} params
 * @returns {{
 *   getTools: () => Array<import('./webhook-tools.js').WebhookTool>,
 *   getHeaders: () => Record<string, string>,
 *   set: (tools: Array<import('./webhook-tools.js').WebhookTool>, headers: Record<string, string>) => void,
 *   validate: (takenNames: Array<string>) => string,
 * }}
 */
export function mountWebhookManager ({ root, onChange }) {
  const list = root.querySelector('#webhook-list');
  const openEditors = new Set();
  let tools = [];
  let headers = {};

  const find = (id) => tools.find((tool) => tool.id === id);
  const metaLine = (tool) => (tool.url ? `${tool.method} ${tool.url}` : t('options.webhookNoUrl'));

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

  const buildInput = (field, value, placeholder = '', type = 'text') => {
    const input = document.createElement('input');
    input.type = type;
    input.value = value;
    input.placeholder = placeholder;
    input.dataset.webhookField = field;
    input.autocomplete = 'off';
    input.spellcheck = false;

    return input;
  };

  const buildArea = (field, value, rows, placeholder = '') => {
    const area = document.createElement('textarea');
    area.rows = rows;
    area.value = value;
    area.placeholder = placeholder;
    area.dataset.webhookField = field;
    area.spellcheck = false;

    return area;
  };

  const buildMethod = (value) => {
    const select = document.createElement('select');
    select.dataset.webhookField = 'method';
    for (const method of ['POST', 'GET']) {
      select.append(new Option(method, method, false, method === value));
    }

    return select;
  };

  const render = () => {
    list.replaceChildren(...tools.map((tool) => {
      const item = document.createElement('li');
      item.className = 'tool webhook';
      item.dataset.id = tool.id;
      const row = document.createElement('div');
      row.className = 'provider-row';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = tool.enabled;
      toggle.dataset.webhookField = 'enabled';
      toggle.setAttribute('aria-label', t('options.enable', { name: tool.name }));
      const name = document.createElement('div');
      name.className = 'provider-name';
      name.innerHTML = '<strong></strong><span></span>';
      name.querySelector('strong').textContent = tool.name || t('options.toolUnnamed');
      name.querySelector('span').textContent = metaLine(tool);
      row.append(toggle, name);
      for (const [action, text] of [['edit', openEditors.has(tool.id) ? t('options.collapse') : t('options.edit')], ['remove', t('options.remove')]]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.webhookAction = action;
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
        buildField(t('options.webhookName'), buildInput('name', tool.name, 'create_ticket'), false, t('options.webhookNameHelp')),
        buildField(t('options.webhookTimeout'), buildInput('timeoutSeconds', String(tool.timeoutSeconds), '20', 'number')),
        buildField(t('options.webhookDescription'), buildArea('description', tool.description, 2, t('options.webhookDescriptionPlaceholder')), true),
        buildField(t('options.webhookMethod'), buildMethod(tool.method)),
        buildField(t('options.webhookUrl'), buildInput('url', tool.url, 'https://example.com/hook'), false, t('options.webhookUrlHelp')),
        buildField(t('options.webhookSchema'), buildArea('inputSchema', tool.inputSchema, 5, '{ "type": "object", "properties": { "title": { "type": "string" } }, "required": ["title"] }'), true),
        buildField(t('options.webhookBody'), buildArea('bodyTemplate', tool.bodyTemplate, 3, '{ "text": "{{title}}" }'), true, t('options.webhookBodyHelp')),
        buildField(t('options.webhookHeaders'), buildArea('headers', headers[tool.id] ?? '', 2, 'Authorization: Bearer …'), true, t('options.webhookHeadersHelp')),
      );
      item.append(row, body);
      linkDisclosure(row.querySelector('[data-webhook-action="edit"]'), body, name.querySelector('strong'));

      return item;
    }));
  };

  list.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-webhook-action]');
    if (!button) {
      return;
    }
    const item = button.closest('.webhook');
    const id = item.dataset.id;
    if (button.dataset.webhookAction === 'edit') {
      if (!openEditors.delete(id)) {
        openEditors.add(id);
      }
      setDisclosure(button, item.querySelector('.tool-body'), openEditors.has(id));

      return;
    }
    if (!confirm(t('options.toolRemoveConfirm', { name: find(id).name || t('options.toolUnnamed') }))) {
      return;
    }
    tools = tools.filter((tool) => tool.id !== id);
    delete headers[id];
    openEditors.delete(id);
    render();
    onChange();
  });

  const update = (event) => {
    const field = event.target.dataset?.webhookField;
    const item = event.target.closest('.webhook');
    if (!field || !item) {
      return;
    }
    event.stopPropagation();
    const tool = find(item.dataset.id);
    const { value } = event.target;
    if (field === 'enabled') {
      tool.enabled = event.target.checked;
    } else if (field === 'headers') {
      headers[tool.id] = value;
    } else if (field === 'timeoutSeconds') {
      tool.timeoutSeconds = Number(value) || 20;
    } else if (field === 'name') {
      tool.name = value.trim().toLowerCase();
    } else {
      tool[field] = ['description', 'inputSchema', 'bodyTemplate'].includes(field) ? value : value.trim();
    }
    item.querySelector('.provider-name strong').textContent = tool.name || t('options.toolUnnamed');
    item.querySelector('.provider-name span').textContent = metaLine(tool);
    onChange();
  };
  list.addEventListener('input', update);
  list.addEventListener('change', update);

  root.querySelector('#add-webhook').addEventListener('click', () => {
    const id = `hook-${Date.now().toString(36)}`;
    tools.push({ id, name: '', description: '', inputSchema: '', url: '', method: 'POST', bodyTemplate: '', timeoutSeconds: 20, enabled: true });
    openEditors.add(id);
    render();
    onChange();
    list.querySelector(`[data-id="${id}"] [data-webhook-field="name"]`)?.focus();
  });

  return {
    getTools: () => tools,
    getHeaders: () => Object.fromEntries(Object.entries(headers).filter(([id, text]) => tools.some((tool) => tool.id === id) && text.trim())),
    set: (nextTools, nextHeaders) => {
      tools = structuredClone(nextTools);
      headers = { ...nextHeaders };
      render();
    },
    validate: (takenNames = []) => {
      const filled = tools.filter((tool) => tool.enabled || tool.name || tool.url);
      const insecure = filled.find((tool) => tool.enabled && exposesSecret(tool.url));
      const found = findWebhookProblem(filled, takenNames) ?? (insecure && { tool: insecure, problem: 'insecure' });
      if (!found) {
        return '';
      }

      return t(`options.webhookProblem.${found.problem}`, { name: found.tool.name || t('options.toolUnnamed') });
    },
  };
}
