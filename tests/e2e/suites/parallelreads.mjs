import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { setup, ok } from '../harness.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*' };
const names = ['slow', 'broken', 'quick', 'write', 'erase'];
const actions = ['write', 'erase'];
const toolOf = (name) => ({ name, description: `Run ${name}.`, inputSchema: { type: 'object', properties: {} } });
const hashOf = (tool) => createHash('sha256').update(JSON.stringify(tool)).digest('hex');
const delays = { slow: 900, broken: 300, quick: 300 };
const state = { round: [], calls: [], active: 0, peak: 0, cut: 0, requests: [], access: 'at-1', refresh: 'rt-1', refreshes: 0 };
const reset = (round) => Object.assign(state, { round, calls: [], active: 0, peak: 0, cut: 0, requests: [] });

const sse = (res, events) => {
  res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
  res.end(events.map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join(''));
};
const json = (res, status, payload, headers = {}) => {
  res.writeHead(status, { ...cors, 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(payload));
};

function answerOpenAi (res, body) {
  state.requests.push(body);
  const calls = state.requests.length === 1 ? state.round : [];
  sse(res, [
    { choices: [{ delta: calls.length ? { tool_calls: calls.map((name, index) => ({ index, id: `call-${index}`, function: { name, arguments: '{}' } })) } : { content: 'Xong.' } }] },
    '[DONE]',
  ]);
}

function answerAnthropic (res, body) {
  state.requests.push(body);
  const calls = state.requests.length === 1 ? state.round : [];
  sse(res, [
    ...calls.map((name, index) => ({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: `call-${index}`, name, input: {} } })),
    ...(calls.length ? [] : [{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Xong.' } }]),
    { type: 'message_stop' },
  ]);
}

async function answerMcp (req, res, message) {
  if (state.expireOnCall && req.url === '/mcp-signed' && message.method === 'tools/call') {
    Object.assign(state, { expireOnCall: false, access: 'at-expired' });
  }
  const reply = (result) => json(res, 200, { jsonrpc: '2.0', id: message.id, result });
  if (req.method !== 'POST') {
    json(res, 405, {});
  } else if (req.url === '/mcp-signed' && req.headers.authorization !== `Bearer ${state.access}`) {
    json(res, 401, { error: 'invalid_token' }, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp-signed"` });
  } else if (message.method === 'initialize') {
    reply({ protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '1' } });
  } else if (message.method?.startsWith('notifications/')) {
    res.writeHead(202, cors);
    res.end();
  } else if (message.method === 'tools/list') {
    reply({ tools: names.map(toolOf) });
  } else if (message.method === 'tools/call') {
    const { name } = message.params;
    state.calls.push(name);
    state.active += 1;
    state.peak = Math.max(state.peak, state.active);
    res.on('close', () => {
      state.active -= 1;
      state.cut += res.writableEnded ? 0 : 1;
    });
    await wait(delays[name] ?? 50);
    if (!res.destroyed) {
      reply({ content: [{ type: 'text', text: `RESULT ${name}` }], isError: name === 'broken' });
    }
  } else {
    json(res, 404, {});
  }
}

function answerToken (res, body) {
  if (new URLSearchParams(body).get('refresh_token') !== state.refresh) {
    json(res, 400, { error: 'invalid_grant' });

    return;
  }
  state.refreshes += 1;
  state.refresh = `rt-new-${state.refreshes}`;
  state.access = `at-new-${state.refreshes}`;
  json(res, 200, { access_token: state.access, refresh_token: state.refresh, token_type: 'Bearer', expires_in: 3600 });
}

const mock = createServer((req, res) => {
  let text = '';
  req.on('data', (chunk) => { text += chunk; });
  req.on('end', () => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
    } else if (req.url.endsWith('/chat/completions')) {
      answerOpenAi(res, JSON.parse(text));
    } else if (req.url.endsWith('/messages')) {
      answerAnthropic(res, JSON.parse(text));
    } else if (req.url.startsWith('/mcp')) {
      answerMcp(req, res, JSON.parse(text || '{}'));
    } else if (req.url === '/token') {
      answerToken(res, text);
    } else if (req.url.startsWith('/.well-known/oauth-protected-resource')) {
      json(res, 200, { resource: `${base}/mcp-signed`, authorization_servers: [base] });
    } else if (req.url.startsWith('/.well-known/oauth-authorization-server')) {
      json(res, 200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    } else {
      json(res, 404, {});
    }
  });
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${mock.address().port}`;
const serverOf = (id, path) => ({ id, name: id, url: `${base}${path}`, readTools: names.filter((name) => !actions.includes(name)), actionTools: actions, blockedTools: [], enabled: true });
const servers = [serverOf('tracker', '/mcp'), serverOf('signed', '/mcp-signed')];
const { context, sw, page, panel, server } = await setup({
  storage: {
    barExpanded: true,
    allowActions: true,
    providers: [
      { id: 'open', preset: 'deepseek', label: 'Open', baseUrl: `${base}/v1`, defaultModel: 'm', models: ['m'] },
      { id: 'an', preset: 'anthropic', label: 'Anthropic', baseUrl: `${base}/v1`, defaultModel: 'm', models: ['m'] },
    ],
    providerChain: [{ id: 'open', enabled: true }, { id: 'an', enabled: false }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
    providerKeys: { open: 'k', an: 'k' },
    mcpServers: servers,
    mcpApproved: Object.fromEntries(servers.map(({ id, url }) => [id, { url, tools: Object.fromEntries(names.map((name) => [name, hashOf(toolOf(name))])) }])),
    mcpAuth: { signed: { url: `${base}/mcp-signed`, client: { client_id: 'c' }, tokens: { access_token: 'at-1', refresh_token: 'rt-1', token_type: 'Bearer' } } },
  },
});
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await panel.evaluate(() => {
  window.unhandled = [];
  window.addEventListener('unhandledrejection', (event) => window.unhandled.push(String(event.reason)));
});
const ask = async (round) => {
  reset(round);
  await panel.click('#new-chat');
  await panel.fill('#prompt', 'Tra cứu');
  await panel.press('#prompt', 'Enter');
};
const waitReply = () => panel.waitForSelector('.message.assistant .reply-actions', { timeout: 20000 });
const until = async (check) => {
  for (let tries = 0; tries < 200 && !check(); tries += 1) {
    await wait(25);
  }
};
const trail = () => panel.$$eval('.thinking-step', (steps) => steps.map((step) => `${step.textContent}${step.hasAttribute('data-failed') ? ' !' : ''}`).join(', '));
const wantTrail = 'Đã gọi tracker · slow, Gọi tracker · broken bị lỗi !, Đã gọi tracker · quick';
const three = ['tracker__slow', 'tracker__broken', 'tracker__quick'];

await ask(three);
await until(() => state.calls.length === 3 && state.active === 1);
await wait(500);
ok('three reads of one round run at once', state.peak === 3, state.peak);
ok('the pill names a call that is still running, and no running call reads as done', (await panel.textContent('.reply-pending .activity')).startsWith('Đang gọi tracker · slow') && await trail() === '', `${await panel.textContent('.reply-pending .activity')} | ${await trail()}`);
await page.screenshot({ path: 'parallelreads-running.png' });
await waitReply();
ok('each step reads right and the failure sits on the call that failed', await trail() === wantTrail, await trail());
const sent = state.requests[1].messages.filter((message) => message.role === 'tool');
ok('results go back in the order of the calls', sent.map((message) => `${message.tool_call_id} ${message.content.match(/RESULT \w+/)?.[0]}`).join() === 'call-0 RESULT slow,call-1 RESULT broken,call-2 RESULT quick', JSON.stringify(sent));
await panel.click('.thinking-toggle');
for (const colorScheme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme });
  await wait(500);
  await page.screenshot({ path: `parallelreads-trail-${colorScheme}.png` });
}

await panel.evaluate(() => {
  window.leaving = 0;
  new MutationObserver(() => { window.leaving = Math.max(window.leaving, document.querySelectorAll('.thinking-label-out').length); }).observe(document.body, { childList: true, subtree: true });
});
await ask([...three, ...three]);
await waitReply();
ok('labels that change together never pile up in the pill', await panel.evaluate(() => window.leaving) === 1, await panel.evaluate(() => window.leaving));

await ask(['tracker__quick', 'tracker__write', 'tracker__erase', 'tracker__slow', 'tracker__quick']);
await panel.waitForSelector('[data-tool-answer="allow"]', { timeout: 10000 });
await wait(400);
ok('reads placed after an action wait for its answer', state.calls.join() === 'quick', state.calls.join());
ok('one card shows at a time', (await panel.$$('.tool-call-actions')).length === 1);
await panel.click('[data-tool-answer="allow"]');
await panel.waitForFunction(() => document.querySelectorAll('.message.tool-call').length === 2 && document.querySelector('[data-tool-answer="allow"]'));
await wait(400);
ok('the second action asks only after the first ran', state.calls.join() === 'quick,write' && (await panel.$$('.tool-call-actions')).length === 1, state.calls.join());
await panel.click('[data-tool-answer="allow"]');
await waitReply();
ok('the reads after both actions overlap', state.calls.slice(0, 3).join() === 'quick,write,erase' && state.peak === 2, `${state.calls.join()} peak ${state.peak}`);

await ask(three.map(() => 'tracker__slow'));
await until(() => state.active === 3);
await panel.click('#send');
await panel.waitForFunction(() => !document.body.classList.contains('busy'));
await wait(300);
ok('stop cuts every running call', state.cut === 3 && state.active === 0, `cut ${state.cut} active ${state.active}`);
ok('stop shows its note and sends nothing more', (await panel.$$eval('.message', (list) => list.at(-1).textContent)).includes('Đã dừng') && state.requests.length === 1);

await ask(three);
await until(() => state.active === 3);
await panel.click('#new-chat');
await until(() => state.active === 0);
await wait(500);
ok('a chat left midway shows none of its steps in the new chat', !(await panel.$('.message.assistant')) && !(await panel.$('.thinking-step')));

state.expireOnCall = true;
await ask(['signed__slow', 'signed__quick', 'signed__quick']);
await waitReply();
const tokens = await sw.evaluate(async () => (await chrome.storage.local.get('mcpAuth')).mcpAuth.signed.tokens);
ok('a sign-in that expires mid-turn is refreshed once and kept', state.refreshes === 1 && tokens?.access_token === state.access, `${state.refreshes} ${JSON.stringify(tokens)}`);
ok('every read still gets its answer after the refresh', state.requests[1].messages.filter((message) => /RESULT/.test(message.content)).length === 3, JSON.stringify(state.requests[1].messages.slice(-3)));

await panel.evaluate(() => {
  window.local = { active: 0, peak: 0, calls: 0 };
  chrome.runtime.connectNative = () => {
    const listeners = [];
    const answer = (id, result) => listeners.forEach((listener) => listener({ type: 'mcp', message: { jsonrpc: '2.0', id, result } }));

    return {
      onMessage: { addListener: (listener) => listeners.push(listener) },
      onDisconnect: { addListener: () => {} },
      disconnect: () => {},
      postMessage: ({ message }) => {
        if (message?.method === 'initialize') {
          setTimeout(() => answer(message.id, { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'local', version: '1' } }));
        } else if (message?.method === 'tools/list') {
          setTimeout(() => answer(message.id, { tools: [{ name: 'look', description: 'Look.', inputSchema: { type: 'object', properties: {} } }] }));
        } else if (message?.method === 'tools/call') {
          window.local.calls += 1;
          window.local.active += 1;
          window.local.peak = Math.max(window.local.peak, window.local.active);
          setTimeout(() => {
            window.local.active -= 1;
            answer(message.id, { content: [{ type: 'text', text: 'RESULT look' }] });
          }, 150);
        }
      },
    };
  };
});
await sw.evaluate(() => chrome.storage.local.set({ browserTools: [{ id: 'l', name: 'desk', label: 'Desk', command: 'desk-mcp', args: [], readTools: ['look'], actionTools: [], blockedTools: [], enabled: true }] }));
await ask(['desk__look', 'desk__look', 'desk__look']);
await waitReply();
const local = await panel.evaluate(() => window.local);
ok('a local server still gets one call at a time', local.calls === 3 && local.peak === 1, JSON.stringify(local));

await sw.evaluate(() => chrome.storage.local.set({ browserTools: [], providerChain: [{ id: 'an', enabled: true }, { id: 'open', enabled: false }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }] }));
await ask(three);
await waitReply();
ok('Anthropic turns overlap reads too', state.peak === 3, state.peak);
const blocks = state.requests[1].messages.at(-1).content;
ok('Anthropic results go back in one user turn in order', blocks.map((block) => `${block.type} ${block.tool_use_id} ${block.content.match(/RESULT \w+/)?.[0]}`).join() === 'tool_result call-0 RESULT slow,tool_result call-1 RESULT broken,tool_result call-2 RESULT quick', JSON.stringify(blocks));
ok('Anthropic steps read right', await trail() === wantTrail, await trail());

ok('nothing was left unhandled', errors.length === 0 && (await panel.evaluate(() => window.unhandled)).length === 0, JSON.stringify([errors, await panel.evaluate(() => window.unhandled)]));
await context.close();
server.close();
mock.closeAllConnections();
mock.close();
