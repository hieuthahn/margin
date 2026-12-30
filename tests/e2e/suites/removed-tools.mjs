import { createServer } from 'node:http';
import { ext, ok, showPane } from '../harness.mjs';
import { openMcpChat } from '../mcp-chat.mjs';
import { startMcpServer, useMcpServers } from '../mock-mcp-server.mjs';

const { context, sw, panel, server, set, send, settle, card, allow, askAfterList } = await openMcpChat();
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const requests = [];
const hooks = createServer((request, response) => {
  requests.push(`${request.method} ${request.url} ${request.headers['x-token'] ?? ''}`);
  response.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }).end('ZEBRA42');
});
await new Promise((resolve) => hooks.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${hooks.address().port}`;
const hook = { id: 'h1', name: 'send_note', description: 'Send a note.', inputSchema: '', url: `${base}/note`, method: 'POST', bodyTemplate: '', timeoutSeconds: 5, enabled: true };
const options = await context.newPage();

/**
 * Change the tools in the settings page and save them.
 * @param {(page: import('playwright-core').Page) => Promise<void>} change
 */
async function saveSettings (change) {
  await options.goto('about:blank');
  await options.goto(`chrome-extension://${ext}/options.html`);
  await showPane(options, 'tools');
  await options.evaluate(() => { window.confirm = () => true; });
  await change(options);
  await options.click('form#options .save');
  await options.waitForFunction(() => document.querySelector('form#options .save').disabled && document.getElementById('status').textContent.trim());
}

const refused = (turn) => turn.result.includes('did not run');
const report = (turn, sent) => `${sent.join()} ${JSON.stringify(turn)}`;

const hookChanges = {
  'was removed': (page) => page.click('#webhook-list [data-webhook-action=remove]'),
  'was turned off': (page) => page.locator('#webhook-list .webhook [data-webhook-field=enabled]').click(),
  'got another address': async (page) => { await page.click('#webhook-list [data-webhook-action=edit]'); await page.fill('#webhook-list [data-webhook-field=url]', `${base}/moved`); },
  'got another header': async (page) => { await page.click('#webhook-list [data-webhook-action=edit]'); await page.fill('#webhook-list [data-webhook-field=headers]', 'X-Token: two'); },
};
for (const [name, change] of Object.entries(hookChanges)) {
  await set({ webhookTools: [hook], webhookHeaders: { h1: 'X-Token: one' }, mcpServers: [] });
  requests.length = 0;
  await send(`webhook that ${name}`);
  await card();
  await saveSettings(change);
  await allow();
  const turn = await settle();
  ok(`a webhook that ${name} while its card was open gets no request of any kind`, requests.length === 0, requests.join());
  ok(`the model hears that the webhook that ${name} did not run, and answers`, refused(turn), JSON.stringify(turn));
}
await set({ webhookTools: [hook], webhookHeaders: { h1: 'X-Token: one' } });
requests.length = 0;
await send('webhook with a new description');
await card();
await saveSettings(async (page) => { await page.click('#webhook-list [data-webhook-action=edit]'); await page.fill('#webhook-list [data-webhook-field=description]', 'Send a short note.'); });
await allow();
let turn = await settle();
ok('a webhook with a new description runs once', turn.result.includes('ZEBRA42') && requests.filter((line) => line.startsWith('POST')).length === 1, report(turn, requests));

const mcp = await startMcpServer('notes', { sessions: new Set() });
const { state } = mcp;
const action = { ...mcp.stored, readTools: [], actionTools: ['look'] };
const useServer = (stored) => useMcpServers(sw, [{ stored, approval: mcp.approval }], { webhookTools: [], webhookHeaders: {}, mcpHeaders: { notes: 'X-Token: one' } });
const mcpChanges = {
  'was removed': (page) => page.click('#mcp-list [data-mcp-action=remove]'),
  'was turned off': (page) => page.locator('#mcp-list .mcp [data-mcp-field=enabled]').click(),
  'got another address': async (page) => { await page.click('#mcp-list [data-mcp-action=edit]'); await page.fill('#mcp-list [data-mcp-field=url]', `${mcp.url}2`); },
  'got another header': async (page) => { await page.click('#mcp-list [data-mcp-action=edit]'); await page.fill('#mcp-list [data-mcp-field=headers]', 'X-Token: two'); },
};
let from = 0;
let received = 0;
const mark = () => { from = state.log.length; received = state.received; };
const isQuiet = () => state.received === received;
const sent = () => state.log.slice(from).map((entry) => `${entry.http} ${entry.method}`);
for (const [name, change] of Object.entries(mcpChanges)) {
  await useServer(mcp.stored);
  turn = await askAfterList(`read of a server that ${name}`, async () => { await saveSettings(change); mark(); });
  ok(`a server that ${name} before a read call gets no request of any kind`, isQuiet(), sent().join());
  ok(`the model hears that the read of a server that ${name} did not run, and answers`, refused(turn), JSON.stringify(turn));

  await useServer(action);
  await send(`action of a server that ${name}`);
  await card();
  await saveSettings(change);
  mark();
  await allow();
  turn = await settle();
  ok(`a server that ${name} while a card was open gets no request of any kind after Allow`, isQuiet(), sent().join());
  ok(`the model hears that the action of a server that ${name} did not run, and answers`, refused(turn), JSON.stringify(turn));
}

await useServer(action);
await send('actions turned off');
await card();
await set({ allowActions: false });
mark();
await allow();
turn = await settle();
ok('an action gets no request once actions were turned off while its card was open', isQuiet() && refused(turn), report(turn, sent()));
await set({ allowActions: true });

await useServer(action);
let ran = state.ran.length;
await send('action after another server came');
await card();
await set({ mcpServers: [{ ...mcp.stored, id: 'other', name: 'other', enabled: false }, action] });
await allow();
turn = await settle();
ok('an action runs once after an unrelated change', state.ran.length === ran + 1 && turn.result.includes('notes answered'), JSON.stringify(turn));

await panel.waitForTimeout(300);
mark();
await saveSettings((page) => page.click('#mcp-list .mcp:last-child [data-mcp-action=remove]'));
await panel.waitForTimeout(500);
ok('closing the connection of a removed server sends it nothing', isQuiet(), sent().join());

await context.close();
server.close();
hooks.close();
await mcp.stop();
