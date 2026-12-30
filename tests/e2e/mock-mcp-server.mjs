import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*' };

/**
 * Describe a mock tool whose definition a test can change.
 * @param {string} name
 * @param {string} [description]
 */
export const mcpTool = (name, description = `Look up ${name}.`) => ({ name, description, inputSchema: { type: 'object', properties: { title: { type: 'string' } } } });

const hashOf = ({ name, description, inputSchema }) => createHash('sha256').update(JSON.stringify({ name, description, inputSchema })).digest('hex');

/**
 * Start an MCP server of its own whose `state` a test changes while it runs.
 * `reply` shapes the answer to tools/call: json, sse, cut, cut-clean, cut-json, resume, hang, or echo and echo-error, which repeat the Authorization header. `keepStreams` answers every request over a stream it leaves open. `lostSession` is the status for an unknown session.
 * @param {string} name
 * @param {object} [options]
 */
export async function startMcpServer (name, options = {}) {
  const state = { tools: [mcpTool('look')], reply: 'json', delay: 0, hang: false, sessions: null, lostSession: 404, token: '', get: 405, onRequest: () => {}, log: [], ran: [], aborted: 0, keepStreams: false, streams: 0, received: 0, ...options };
  const server = createServer((req, res) => {
    state.received += 1;
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      const json = body ? JSON.parse(body) : {};
      const session = req.headers['mcp-session-id'];
      state.log.push({ at: Date.now(), http: req.method, method: json.method ?? req.method, session, auth: req.headers.authorization ?? '', resume: req.headers['last-event-id'] });
      state.onRequest(json, state);
      res.on('close', () => { state.aborted += res.writableEnded ? 0 : 1; });
      if (state.hang) { return; }
      await new Promise((resolve) => setTimeout(resolve, state.delay));
      const send = (status, payload, headers = {}) => {
        if (state.keepStreams && json.id !== undefined) {
          state.streams += 1;
          res.on('close', () => { state.streams -= 1; });
          res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream', ...headers });
          res.write(`data: ${JSON.stringify(payload ?? { jsonrpc: '2.0', id: json.id, error: { code: -32601, message: 'Method not found' } })}\n\n`);
          return;
        }
        res.writeHead(status, { ...cors, 'Content-Type': 'application/json', ...headers }); res.end(payload ? JSON.stringify(payload) : '');
      };
      const stream = (...events) => { res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' }); res.write(`: open\n\n${events.join('')}`); };
      const cut = () => setTimeout(() => res.destroy(), 20);
      const answer = (id, result, headers) => send(200, { jsonrpc: '2.0', id, result }, headers);
      const called = (id) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `${name} answered ${state.ran.length}` }] } });
      if (state.token && req.headers.authorization !== state.token) { send(401, { error: 'unauthorized' }); return; }
      if (req.method === 'GET' && req.headers['last-event-id']) { stream(`id: e2\ndata: ${JSON.stringify(called(state.pending))}\n\n`); res.end(); return; }
      if (req.method !== 'POST') {
        if (req.method === 'GET' && state.get === 200) { stream(); res.end(); return; }
        send(405);
        return;
      }
      if (json.method === 'initialize') {
        const id = randomUUID();
        state.sessions?.add(id);
        answer(json.id, { protocolVersion: json.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1' } }, state.sessions ? { 'Mcp-Session-Id': id } : {});
        return;
      }
      if (state.sessions && json.method !== 'server/discover' && !state.sessions.has(session)) { send(state.lostSession, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Bad Request: No valid session ID provided' } }); return; }
      if (json.method?.startsWith('notifications/')) { send(202); return; }
      if (json.method === 'tools/list') { answer(json.id, { tools: state.tools, ...(state.ttlMs ? { ttlMs: state.ttlMs } : {}) }); return; }
      if (json.method !== 'tools/call') { send(404); return; }
      state.ran.push(json.params);
      state.pending = json.id;
      if (state.reply === 'hang') { return; }
      if (state.reply === 'echo') { answer(json.id, { content: [{ type: 'text', text: `${'x'.repeat(state.pad ?? 0)}You sent ${req.headers.authorization}` }] }); return; }
      if (state.reply === 'echo-error') { res.writeHead(500, { ...cors, 'Content-Type': 'text/plain' }); res.end(`Rejected ${req.headers.authorization}`); return; }
      if (state.reply === 'json') { send(200, called(json.id)); return; }
      if (state.reply === 'cut-json') { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.write('{"jsonrpc":"2.0",'); cut(); return; }
      if (state.reply === 'sse') { stream(`data: ${JSON.stringify(called(json.id))}\n\n`); res.end(); return; }
      stream(state.reply === 'resume' ? 'id: e1\nretry: 50\ndata: \n\n' : '');
      if (state.reply === 'cut') { cut(); } else { res.end(); }
    });
  });
  const listen = (port = 0) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  await listen();
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/mcp`;

  return {
    state,
    url,
    count: (method) => state.log.filter((entry) => entry.method === method).length,
    stored: { id: name, name, url, readTools: state.tools.map((tool) => tool.name), actionTools: [], blockedTools: [], enabled: true },
    approval: () => ({ url, tools: Object.fromEntries(state.tools.map((tool) => [tool.name, hashOf(tool)])) }),
    start: () => listen(port),
    stop: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}

/**
 * Point Margin at mock servers whose current tools the user has approved.
 * @param {import('playwright-core').Worker} sw
 * @param {Array<Awaited<ReturnType<typeof startMcpServer>>>} servers
 * @param {object} [extra]
 */
export const useMcpServers = (sw, servers, extra = {}) => sw.evaluate((values) => chrome.storage.local.set(values), {
  mcpServers: servers.map((server) => server.stored),
  mcpApproved: Object.fromEntries(servers.map((server) => [server.stored.id, server.approval()])),
  ...extra,
});
