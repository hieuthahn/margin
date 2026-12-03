import { createServer } from 'node:http';
import { setup, ok, ext } from '../harness.mjs';
const { context, sw, panel, server, chats } = await setup({ model: 'toolcall' });
const seen = [];
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS', 'Access-Control-Expose-Headers': '*' };
const oauthServer = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    const port = req.socket.localPort;
    const json = (status, payload, headers = {}) => { res.writeHead(status, { ...cors, 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(payload)); };
    seen.push({ host: req.headers.host, url: req.url, secret: req.headers['x-secret'] ?? '' });
    if (req.url.startsWith('/.well-known/oauth-protected-resource')) { json(200, { resource: `http://127.0.0.1:${port}/mcp`, authorization_servers: [`http://localhost:${port}`] }); return; }
    if (req.url.startsWith('/.well-known/')) { json(200, { issuer: `http://localhost:${port}`, authorization_endpoint: `http://localhost:${port}/authorize`, token_endpoint: `http://localhost:${port}/token`, registration_endpoint: `http://localhost:${port}/register`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] }); return; }
    if (req.url.startsWith('/mcp')) { json(401, { error: 'invalid_token' }, { 'WWW-Authenticate': `Bearer resource_metadata="http://127.0.0.1:${port}/.well-known/oauth-protected-resource/mcp"` }); return; }
    json(404, { error: 'not_found' });
  });
});
await new Promise((resolve) => oauthServer.listen(0, '127.0.0.1', resolve));
const oauthPort = oauthServer.address().port;
const sent = [];
await context.route('http://margin-public.invalid/**', async (route) => {
  sent.push({ url: route.request().url(), auth: route.request().headers().authorization ?? '' });
  await route.fulfill({ status: 500, body: 'no' });
});

const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#tools`);
await opt.waitForSelector('#mcp');
await opt.evaluate(() => {
  chrome.permissions.request = async () => true;
  chrome.identity.launchWebAuthFlow = async () => {
    throw new Error('sign-in skipped');
  };
});
await opt.click('#add-mcp');
const row = opt.locator('#mcp-list .mcp').last();
const check = async (url, headers) => {
  await row.locator('[data-mcp-field=name]').fill('secure');
  await row.locator('[data-mcp-field=url]').fill(url);
  await row.locator('[data-mcp-field=headers]').fill(headers);
  await row.locator('[data-mcp-action=inspect]').click();
  await opt.waitForFunction(() => /Server có|Không kiểm tra/.test(document.querySelector('.mcp-review .hint')?.textContent ?? ''), null, { timeout: 20000 });

  return opt.textContent('.mcp-review .hint');
};

await check(`http://127.0.0.1:${oauthPort}/mcp`, 'X-Secret: s1');
const elsewhere = seen.filter((entry) => entry.host === `localhost:${oauthPort}`);
const home = seen.filter((entry) => entry.host === `127.0.0.1:${oauthPort}`);
ok('sign-in discovery reached the authorization server on another origin', elsewhere.length > 0, JSON.stringify(seen));
ok('MCP headers never reach another origin', elsewhere.every((entry) => entry.secret === ''), JSON.stringify(elsewhere));
ok('MCP headers still reach the server itself', home.some((entry) => entry.url.startsWith('/mcp') && entry.secret === 's1'), JSON.stringify(home));

const publicHint = await check('http://margin-public.invalid/mcp', 'Authorization: Bearer s2');
ok('Check refuses MCP headers over http to a public host', publicHint.includes('Margin không gửi header tới margin-public.invalid'), publicHint);
ok('no MCP request reached the public http host', sent.length === 0, JSON.stringify(sent));
await check('http://margin-public.invalid/mcp', '');
ok('MCP without headers still reaches a public http host', sent.length > 0 && sent.every((entry) => entry.auth === ''), JSON.stringify(sent));
sent.length = 0;
await opt.close();

await sw.evaluate(() => chrome.storage.local.set({
  webhookTools: [{ id: 'h1', name: 'create_ticket', description: 'Create a ticket.', inputSchema: '{"type":"object","properties":{"title":{"type":"string"}}}', url: 'http://margin-public.invalid/hook', method: 'POST', bodyTemplate: '', timeoutSeconds: 20, enabled: true }],
  webhookHeaders: { h1: 'Authorization: Bearer hook-secret' },
}));
await panel.click('#new-chat');
await panel.fill('#prompt', 'Tạo ticket');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
await panel.click('[data-tool-answer="allow"]');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 20000 });
const toolResult = chats().at(-1)?.json.messages.find((message) => message.role === 'tool')?.content ?? '';
ok('webhook refuses headers over http to a public host', toolResult.includes('Margin không gửi header tới margin-public.invalid'), toolResult);
ok('no webhook request reached the public http host', sent.length === 0, JSON.stringify(sent));
await context.close(); server.close(); oauthServer.close();
