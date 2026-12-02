import { createServer } from 'node:http';
import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { ok, panelUrl } from '../harness.mjs';

const state = {
  a: { access: 'at-a-fresh', refresh: 'rt-a', refreshed: 0 },
  b: { access: 'at-b-fresh', refresh: 'rt-b', refreshed: 0 },
};

const server = createServer((req, res) => {
  const port = req.socket.localPort;
  const base = `http://127.0.0.1:${port}`;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS', 'Access-Control-Expose-Headers': '*' };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const send = (status, payload, extra = {}) => {
      res.writeHead(status, { ...cors, 'Content-Type': 'application/json', ...extra });
      res.end(JSON.stringify(payload));
    };
    const url = new URL(req.url, base);
    if (url.pathname === '/page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>MCP race</title><article><p>Hello MCP</p></article>');
      return;
    }
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource/mcp-')) {
      const which = url.pathname.endsWith('mcp-a') ? 'a' : 'b';
      send(200, { resource: `${base}/mcp-${which}`, authorization_servers: [`${base}/auth-${which}`] });
      return;
    }
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server') || url.pathname.startsWith('/.well-known/openid-configuration')) {
      const which = url.pathname.includes('auth-b') ? 'b' : 'a';
      send(200, {
        issuer: `${base}/auth-${which}`,
        authorization_endpoint: `${base}/authorize-${which}`,
        token_endpoint: `${base}/token-${which}`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
      return;
    }
    if (url.pathname === '/token-a' || url.pathname === '/token-b') {
      const which = url.pathname.endsWith('-a') ? 'a' : 'b';
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === state[which].refresh) {
        state[which].refreshed += 1;
        send(200, { access_token: state[which].access, refresh_token: state[which].refresh, token_type: 'Bearer', expires_in: 3600 });
        return;
      }
      send(400, { error: 'invalid_grant' });
      return;
    }
    if (url.pathname === '/mcp-a' || url.pathname === '/mcp-b') {
      const which = url.pathname.endsWith('-a') ? 'a' : 'b';
      if (req.method !== 'POST') {
        res.writeHead(405, cors);
        res.end();
        return;
      }
      if (req.headers.authorization !== `Bearer ${state[which].access}`) {
        send(401, { error: 'invalid_token' }, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp-${which}"` });
        return;
      }
      const json = JSON.parse(body || '{}');
      if (json.method === 'initialize') {
        send(200, { jsonrpc: '2.0', id: json.id, result: { protocolVersion: json.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: `srv-${which}`, version: '1.0.0' } } });
        return;
      }
      if (json.method?.startsWith('notifications/')) {
        res.writeHead(202, cors);
        res.end();
        return;
      }
      if (json.method === 'tools/list') {
        send(200, { jsonrpc: '2.0', id: json.id, result: { tools: [{ name: `ping_${which}`, description: `Ping ${which}`, inputSchema: { type: 'object', properties: {} } }] } });
        return;
      }
      send(404, { error: 'unknown' });
      return;
    }
    if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
      res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Done.' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404, cors);
    res.end();
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true,
  locale: 'vi-VN',
  viewport: { width: 900, height: 900 },
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');

await sw.evaluate((urlBase) => chrome.storage.local.set({
  providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: `${urlBase}/v1`, defaultModel: 'm-a', models: ['m-a'] }],
  providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { ds: 'k' },
  browserTools: [],
  barExpanded: true,
  mcpServers: [
    { id: 'srv-a', name: 'srva', url: `${urlBase}/mcp-a`, readTools: ['ping_a'], actionTools: [], blockedTools: [], enabled: true },
    { id: 'srv-b', name: 'srvb', url: `${urlBase}/mcp-b`, readTools: ['ping_b'], actionTools: [], blockedTools: [], enabled: true },
  ],
  mcpAuth: {
    'srv-a': { url: `${urlBase}/mcp-a`, client: { client_id: 'c-a' }, tokens: { access_token: 'at-a-stale', refresh_token: 'rt-a', token_type: 'Bearer' } },
    'srv-b': { url: `${urlBase}/mcp-b`, client: { client_id: 'c-b' }, tokens: { access_token: 'at-b-stale', refresh_token: 'rt-b', token_type: 'Bearer' } },
  },
}), base);

const page = await context.newPage();
await page.goto(`${base}/page`);
await page.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');

await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    const result = await rawGet(keys);
    if (keys === 'mcpAuth') {
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
    return result;
  };
});

await panel.fill('#prompt', 'Check both MCP servers');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });

const savedAuth = await sw.evaluate(async () => (await chrome.storage.local.get('mcpAuth')).mcpAuth ?? {});
ok('both servers refreshed concurrently', state.a.refreshed === 1 && state.b.refreshed === 1, JSON.stringify(state));
ok('both servers keep their refreshed tokens in storage', savedAuth['srv-a']?.tokens?.access_token === 'at-a-fresh' && savedAuth['srv-b']?.tokens?.access_token === 'at-b-fresh', JSON.stringify({ a: savedAuth['srv-a']?.tokens?.access_token, b: savedAuth['srv-b']?.tokens?.access_token }));

await panel.click('#new-chat');
await panel.fill('#prompt', 'Second turn reuses both tokens');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
ok('second turn needs no extra refresh for either server', state.a.refreshed === 1 && state.b.refreshed === 1, JSON.stringify(state));

await page.close();
await context.close();
server.close();
