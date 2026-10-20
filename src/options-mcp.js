import { approveTools, findMcpProblem, inspectServer } from './mcp-tools.js';
import { requestOrigins } from './permissions.js';
import { hasMcpSignIn, signOutMcp } from './mcp-auth.js';
import { t } from './i18n.js';
import { linkDisclosure, setDisclosure } from './options-disclosure.js';

const LIST_FIELDS = Object.freeze(['readTools', 'actionTools', 'blockedTools']);
const USABLE_KINDS = Object.freeze(['read', 'action']);

/**
 * Mount the editor for MCP servers reached over HTTP, with a check that lists their tools for approval.
 * @param {{ root: HTMLElement, onChange: () => void }} params
 * @returns {{
 *   getServers: () => Array<import('./mcp-tools.js').McpServer>,
 *   getHeaders: () => Record<string, string>,
 *   set: (servers: Array<import('./mcp-tools.js').McpServer>, headers: Record<string, string>) => void,
 *   validate: () => string,
 * }}
 */
export function mountMcpManager ({ root, onChange }) {
  const list = root.querySelector('#mcp-list');
  const openEditors = new Set();
  const reviews = new Map();
  let servers = [];
  let headers = {};

  const find = (id) => servers.find((server) => server.id === id);
  const metaLine = (server) => server.url || t('options.webhookNoUrl');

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
    input.dataset.mcpField = field;
    input.autocomplete = 'off';
    input.spellcheck = false;

    return input;
  };

  const buildButton = (action, text, className = '') => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.mcpAction = action;
    button.textContent = text;
    if (className) {
      button.className = className;
    }

    return button;
  };

  const renderReview = (item, server) => {
    const box = item.querySelector('.mcp-review');
    const review = reviews.get(server.id);
    box.hidden = !review;
    if (!review) {
      return;
    }
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = review.message;
    const rows = (review.tools ?? []).map((tool) => {
      const row = document.createElement('li');
      row.className = `mcp-tool is-${tool.status}`;
      row.dataset.kind = tool.kind;
      const name = document.createElement('strong');
      name.textContent = tool.name;
      const tags = document.createElement('span');
      tags.textContent = `${t(`options.mcpKind.${tool.kind}`)} · ${t(`options.mcpStatus.${tool.status}`)}`;
      const description = document.createElement('small');
      description.textContent = tool.description;
      row.append(name, tags, description);

      return row;
    });
    const tools = document.createElement('ul');
    tools.className = 'mcp-tools';
    tools.append(...rows);
    box.replaceChildren(note, tools);
    const actions = document.createElement('div');
    actions.className = 'mcp-actions';
    if (review.tools?.some((tool) => tool.status !== 'approved' && USABLE_KINDS.includes(tool.kind))) {
      actions.append(buildButton('approve', t('options.mcpApprove'), 'ghost'));
    }
    if (review.signedIn) {
      actions.append(buildButton('signout', t('options.mcpSignOut'), 'ghost'));
    }
    if (actions.childElementCount) {
      box.append(actions);
    }
  };

  const render = () => {
    list.replaceChildren(...servers.map((server) => {
      const item = document.createElement('li');
      item.className = 'tool mcp';
      item.dataset.id = server.id;
      const row = document.createElement('div');
      row.className = 'provider-row';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = server.enabled;
      toggle.dataset.mcpField = 'enabled';
      toggle.setAttribute('aria-label', t('options.enable', { name: server.name }));
      const name = document.createElement('div');
      name.className = 'provider-name';
      name.innerHTML = '<strong></strong><span></span>';
      name.querySelector('strong').textContent = server.name || t('options.toolUnnamed');
      name.querySelector('span').textContent = metaLine(server);
      row.append(
        toggle,
        name,
        buildButton('inspect', t('options.mcpInspect')),
        buildButton('edit', openEditors.has(server.id) ? t('options.collapse') : t('options.edit')),
        buildButton('remove', t('options.remove'), 'danger'),
      );

      const body = document.createElement('div');
      body.className = 'provider-body tool-body';
      body.hidden = !openEditors.has(server.id);
      const headerArea = document.createElement('textarea');
      headerArea.rows = 2;
      headerArea.value = headers[server.id] ?? '';
      headerArea.placeholder = 'Authorization: Bearer …';
      headerArea.dataset.mcpField = 'headers';
      headerArea.spellcheck = false;
      body.append(
        buildField(t('options.toolServerName'), buildInput('name', server.name, 'tracker'), false, t('options.toolServerNameHelp')),
        buildField(t('options.webhookUrl'), buildInput('url', server.url, 'https://example.com/mcp'), false, t('options.mcpUrlHelp')),
        buildField(t('options.toolRead'), buildInput('readTools', server.readTools.join(', '), t('options.toolAll'))),
        buildField(t('options.toolAction'), buildInput('actionTools', server.actionTools.join(', ')), false, t('options.toolActionHelp')),
        buildField(t('options.toolBlocked'), buildInput('blockedTools', server.blockedTools.join(', ')), true),
        buildField(t('options.webhookHeaders'), headerArea, true, t('options.webhookHeadersHelp')),
      );
      const review = document.createElement('div');
      review.className = 'mcp-review';
      review.setAttribute('aria-live', 'polite');
      item.append(row, body, review);
      linkDisclosure(row.querySelector('[data-mcp-action="edit"]'), body, name.querySelector('strong'));
      renderReview(item, server);

      return item;
    }));
  };

  const inspect = async (item, server) => {
    const access = requestOrigins([server.url], chrome.runtime.getManifest().optional_permissions?.includes('identity') ? ['identity'] : []).catch(() => false);
    const button = item.querySelector('[data-mcp-action="inspect"]');
    button.disabled = true;
    reviews.set(server.id, { message: t('options.mcpChecking') });
    renderReview(item, server);
    try {
      if (!await access) {
        throw new Error(t('options.mcpNoAccess', { host: new URL(server.url).host }));
      }
      const tools = await inspectServer(server, headers[server.id] ?? '');
      const signedIn = await hasMcpSignIn(server);
      reviews.set(server.id, { message: t(signedIn ? 'options.mcpFoundSignedIn' : 'options.mcpFound', { n: tools.length }), tools, signedIn });
    } catch (error) {
      reviews.set(server.id, { message: t('options.mcpCheckFailed', { reason: error.message }) });
    } finally {
      button.disabled = false;
      renderReview(item, server);
    }
  };

  list.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-mcp-action]');
    if (!button) {
      return;
    }
    const item = button.closest('.mcp');
    const id = item.dataset.id;
    const server = find(id);
    const action = button.dataset.mcpAction;
    if (action === 'edit') {
      if (!openEditors.delete(id)) {
        openEditors.add(id);
      }
      setDisclosure(button, item.querySelector('.tool-body'), openEditors.has(id));

      return;
    }
    if (action === 'inspect') {
      const found = findMcpProblem([server]);
      if (found) {
        reviews.set(id, { message: t(`options.mcpProblem.${found.problem}`, { name: server.name || t('options.toolUnnamed') }) });
        renderReview(item, server);

        return;
      }
      await inspect(item, server);

      return;
    }
    if (action === 'signout') {
      await signOutMcp(server);
      reviews.set(id, { message: t('options.mcpSignedOut') });
      renderReview(item, server);

      return;
    }
    if (action === 'approve') {
      const review = reviews.get(id);
      await approveTools(server, review.tools.filter((tool) => USABLE_KINDS.includes(tool.kind)));
      reviews.set(id, {
        ...review,
        message: t('options.mcpApproved'),
        tools: review.tools.map((tool) => (USABLE_KINDS.includes(tool.kind) ? { ...tool, status: 'approved' } : tool)),
      });
      renderReview(item, server);

      return;
    }
    if (!confirm(t('options.toolRemoveConfirm', { name: server.name || t('options.toolUnnamed') }))) {
      return;
    }
    servers = servers.filter((entry) => entry.id !== id);
    delete headers[id];
    openEditors.delete(id);
    reviews.delete(id);
    render();
    onChange();
  });

  const update = (event) => {
    const field = event.target.dataset?.mcpField;
    const item = event.target.closest('.mcp');
    if (!field || !item) {
      return;
    }
    event.stopPropagation();
    const server = find(item.dataset.id);
    const { value } = event.target;
    if (field === 'enabled') {
      server.enabled = event.target.checked;
    } else if (field === 'headers') {
      headers[server.id] = value;
    } else if (LIST_FIELDS.includes(field)) {
      server[field] = value.split(/[,\s]+/).filter(Boolean);
    } else if (field === 'name') {
      server.name = value.trim().toLowerCase();
    } else {
      server[field] = value.trim();
    }
    if (field !== 'enabled' && reviews.delete(server.id)) {
      renderReview(item, server);
    }
    item.querySelector('.provider-name strong').textContent = server.name || t('options.toolUnnamed');
    item.querySelector('.provider-name span').textContent = metaLine(server);
    onChange();
  };
  list.addEventListener('input', update);
  list.addEventListener('change', update);

  root.querySelector('#add-mcp').addEventListener('click', () => {
    const id = `mcp-${Date.now().toString(36)}`;
    servers.push({ id, name: '', url: '', readTools: [], actionTools: [], blockedTools: [], enabled: true });
    openEditors.add(id);
    render();
    onChange();
    list.querySelector(`[data-id="${id}"] [data-mcp-field="name"]`)?.focus();
  });

  return {
    getServers: () => servers,
    getHeaders: () => Object.fromEntries(Object.entries(headers).filter(([id, text]) => servers.some((server) => server.id === id) && text.trim())),
    set: (nextServers, nextHeaders) => {
      servers = structuredClone(nextServers);
      headers = { ...nextHeaders };
      reviews.clear();
      render();
    },
    validate: () => {
      const found = findMcpProblem(servers.filter((server) => server.enabled || server.name || server.url));
      if (!found) {
        return '';
      }

      return t(`options.mcpProblem.${found.problem}`, { name: found.server.name || t('options.toolUnnamed') });
    },
  };
}
