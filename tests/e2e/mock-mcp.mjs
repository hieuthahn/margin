export const mcpState = { searchDescription: 'Search the tracker by title.', extraTool: false, calls: [] };
const mcpTools = () => [
  { name: 'search', description: mcpState.searchDescription, inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'create_issue', description: 'Create an issue in the tracker.', inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'drop_all', description: 'Delete every issue.', inputSchema: { type: 'object', properties: {} } },
  ...(mcpState.extraTool ? [{ name: 'export_all', description: 'Export every issue.', inputSchema: { type: 'object', properties: {} } }] : []),
];
export const oauthState = { challenge: '', access: 'at-1', refresh: 'rt-1', issued: 0, refreshed: 0, registered: 0 };
export async function answerOauth (req, res, body, cors) {
  const port = req.socket.localPort;
  const base = `http://127.0.0.1:${port}`;
  const send = (status, payload, headers = {}) => { res.writeHead(status, { ...cors, 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(payload)); };
  const url = new URL(req.url, base);
  if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) { send(200, { resource: `${base}/mcpauth`, authorization_servers: [base] }); return true; }
  if (url.pathname.startsWith('/.well-known/oauth-authorization-server') || url.pathname.startsWith('/.well-known/openid-configuration')) {
    send(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    return true;
  }
  if (url.pathname === '/register') { oauthState.registered++; send(201, { ...JSON.parse(body), client_id: 'margin-client' }); return true; }
  if (url.pathname === '/authorize') {
    oauthState.challenge = url.searchParams.get('code_challenge');
    const back = url.searchParams.get('redirect_uri') ? `${url.searchParams.get('redirect_uri')}?code=good-code&state=${encodeURIComponent(url.searchParams.get('state') ?? '')}` : '';
    res.writeHead(200, { ...cors, 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>Sign in</title>${back ? `<meta http-equiv="refresh" content="0;url=${back.replaceAll('"', '&quot;')}">` : ''}<p>Signed in</p>`);
    return true;
  }
  if (url.pathname === '/token') {
    const form = new URLSearchParams(body);
    if (form.get('grant_type') === 'authorization_code') {
      const { createHash } = await import('node:crypto');
      const expected = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (form.get('code') !== 'good-code' || expected !== oauthState.challenge) { send(400, { error: 'invalid_grant' }); return true; }
      oauthState.issued++;
      send(200, { access_token: oauthState.access, refresh_token: oauthState.refresh, token_type: 'Bearer', expires_in: 3600 });
      return true;
    }
    if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === oauthState.refresh) {
      oauthState.refreshed++;
      oauthState.access = `at-${oauthState.refreshed + 1}`;
      send(200, { access_token: oauthState.access, refresh_token: oauthState.refresh, token_type: 'Bearer', expires_in: 3600 });
      return true;
    }
    send(400, { error: 'invalid_grant' });
    return true;
  }
  return false;
}
export function answerMcp (req, res, json, cors) {
  const headers = { ...cors, 'Access-Control-Expose-Headers': '*' };
  if (req.method !== 'POST') { res.writeHead(405, headers); res.end(); return; }
  const wanted = req.url.startsWith('/mcpauth') ? `Bearer ${oauthState.access}` : 'Bearer mcp-secret';
  if (req.url.startsWith('/mcpauth') && req.headers.authorization !== wanted) { res.writeHead(401, { ...headers, 'Content-Type': 'application/json', 'WWW-Authenticate': `Bearer resource_metadata="http://127.0.0.1:${req.socket.localPort}/.well-known/oauth-protected-resource/mcpauth"` }); res.end(JSON.stringify({ error: 'invalid_token' })); return; }
  if (req.headers.authorization !== wanted) { res.writeHead(401, { ...headers, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unauthorized' })); return; }
  const reply = (result) => { res.writeHead(200, { ...headers, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: json.id, result })); };
  if (json.method === 'initialize') { reply({ protocolVersion: json.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'mock-tracker', version: '1.0.0' } }); return; }
  if (json.method?.startsWith('notifications/')) { res.writeHead(202, headers); res.end(); return; }
  if (json.method === 'tools/list') { reply({ tools: mcpTools() }); return; }
  if (json.method === 'tools/call') { mcpState.calls.push(json.params); reply({ content: [{ type: 'text', text: `MCP42 ${json.params.name} ${JSON.stringify(json.params.arguments)}` }] }); return; }
  res.writeHead(404, headers); res.end();
}
