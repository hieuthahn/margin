import { setup, ok, ext, showPane } from '../harness.mjs';
const { context, server } = await setup();
const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html`);
const cases = [
  { list: 'providers', pane: 'providers', item: '.provider[data-id="ds"]', button: '[data-action="edit"]' },
  { list: 'skills', pane: 'skills', item: '.skill', button: '[data-skill-action="edit"]' },
  { list: 'local tools', pane: 'tools', add: '#add-tool', field: '[data-tool-field="label"]', item: '.tool:not(.webhook):not(.mcp)', button: '[data-tool-action="edit"]' },
  { list: 'webhooks', pane: 'tools', add: '#add-webhook', field: '[data-webhook-field="name"]', item: '.webhook', button: '[data-webhook-action="edit"]' },
  { list: 'MCP servers', pane: 'tools', add: '#add-mcp', field: '[data-mcp-field="name"]', item: '.mcp', button: '[data-mcp-action="edit"]' },
];
const read = (item, button) => options.evaluate(({ item, button }) => {
  const row = [...document.querySelectorAll(item)].at(-1);
  const toggle = row.querySelector(button);
  const controlled = document.getElementById(toggle.getAttribute('aria-controls') ?? '');

  return {
    expanded: toggle.getAttribute('aria-expanded'),
    label: (toggle.getAttribute('aria-labelledby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ') || (toggle.getAttribute('aria-label') ?? ''),
    text: toggle.textContent,
    name: row.querySelector('.provider-name strong').textContent,
    controlsBody: Boolean(controlled && row.contains(controlled) && controlled.matches('.provider-body')),
    open: controlled ? !controlled.hidden : null,
  };
}, { item, button });
for (const entry of cases) {
  await showPane(options, entry.pane);
  if (entry.add) {
    await options.click(entry.add);
    await options.locator(`${entry.item} ${entry.field}`).last().fill(`thử ${entry.list}`);
  }
  const toggle = options.locator(`${entry.item} ${entry.button}`).last();
  await toggle.click();
  const first = await read(entry.item, entry.button);
  await toggle.click();
  const second = await read(entry.item, entry.button);
  const tracks = (state) => state.controlsBody && state.expanded === String(state.open);
  ok(`${entry.list}: aria-expanded follows the editor it controls`, tracks(first) && tracks(second) && first.expanded !== second.expanded, JSON.stringify({ first, second }));
  ok(`${entry.list}: the button name says which item it acts on`, [first, second].every((state) => state.name.length > 0 && state.label.includes(state.name) && state.label.startsWith(state.text)), JSON.stringify({ first, second }));
}
await context.close(); server.close();
