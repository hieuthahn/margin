import { setup, ok } from '../harness.mjs';
const { context, sw, page, panel, server } = await setup();
const text = (selector) => panel.$eval(selector, (e) => e.textContent.trim());
await sw.evaluate(() => chrome.storage.local.set({
  browserTools: [{ id: 'crest', preset: 'crest', enabled: true }],
  webhookTools: [{ id: 'h1', name: 'create_ticket', description: '', inputSchema: '', url: 'https://hooks.example.com/t', method: 'POST', bodyTemplate: '', timeoutSeconds: 20, enabled: true }],
}));
await panel.waitForFunction(() => document.querySelector('#tools-chip').title.includes('create_ticket'));
ok('chip counts browser and webhook tools', (await text('#tools-chip')) === '2' && (await panel.$eval('#tools-chip', (c) => c.title)) === 'Crest, create_ticket', await text('#tools-chip'));
await panel.click('#tools-chip');
await panel.waitForSelector('#tools-pop:popover-open');
const titles = await panel.$$eval('#tools-pop .tools-title', (all) => all.map((e) => e.textContent));
ok('popover has a webhook group', titles.includes('Tool webhook'), JSON.stringify(titles));
const rows = await panel.$$eval('#tools-pop .tools-row:has(input[data-tool-id]), #tools-pop .tools-row:has(input[data-webhook-id])', (all) => all.map((r) => ({ cls: r.className, h: Math.round(r.getBoundingClientRect().height) })));
ok('webhook row matches the browser tool row', rows.length === 2 && new Set(rows.map((r) => `${r.cls}|${r.h}`)).size === 1, JSON.stringify(rows));
await panel.locator('#tools-pop input[data-webhook-id="h1"]').uncheck();
await panel.waitForFunction(() => !document.querySelector('#tools-chip').title.includes('create_ticket'));
ok('webhook switch writes storage', (await sw.evaluate(() => chrome.storage.local.get('webhookTools'))).webhookTools[0].enabled === false);
await panel.locator('#tools-pop input[data-tool-id="crest"]').uncheck();
await panel.waitForFunction(() => document.querySelector('#tools-chip').classList.contains('is-off'));
ok('chip says off only when both kinds are off', (await text('#tools-chip')) === 'Tắt');
await page.keyboard.press('Escape');
await sw.evaluate(() => chrome.storage.local.set({ mcpServers: [{ id: 'm1', name: 'tracker', url: 'https://mcp.example.com/mcp', readTools: [], actionTools: [], blockedTools: [], enabled: true }] }));
await panel.waitForFunction(() => document.querySelector('#tools-chip').textContent.trim() === 'tracker');
ok('chip names a lone MCP server', true);
await panel.click('#tools-chip');
await panel.waitForSelector('#tools-pop:popover-open');
const mcpTitles = await panel.$$eval('#tools-pop .tools-title', (all) => all.map((e) => e.textContent));
ok('popover has an MCP group', mcpTitles.includes('MCP server'), JSON.stringify(mcpTitles));
const mcpRows = await panel.$$eval('#tools-pop .tools-row:has(input[data-tool-id]), #tools-pop .tools-row:has(input[data-mcp-id])', (all) => all.map((r) => `${r.className}|${Math.round(r.getBoundingClientRect().height)}`));
ok('MCP row matches the browser tool row', mcpRows.length === 2 && new Set(mcpRows).size === 1, JSON.stringify(mcpRows));
await panel.locator('#tools-pop input[data-mcp-id="m1"]').uncheck();
await panel.waitForFunction(() => document.querySelector('#tools-chip').classList.contains('is-off'));
ok('MCP switch writes storage', (await sw.evaluate(() => chrome.storage.local.get('mcpServers'))).mcpServers[0].enabled === false);
await context.close(); server.close();
