import { readFileSync } from 'node:fs';
import { fixturesDir } from './paths.mjs';
import { createServer } from 'node:http';
export const log = [];
export const mcpState = { searchDescription: 'Search the tracker by title.', extraTool: false, calls: [] };
const mcpTools = () => [
  { name: 'search', description: mcpState.searchDescription, inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'create_issue', description: 'Create an issue in the tracker.', inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'drop_all', description: 'Delete every issue.', inputSchema: { type: 'object', properties: {} } },
  ...(mcpState.extraTool ? [{ name: 'export_all', description: 'Export every issue.', inputSchema: { type: 'object', properties: {} } }] : []),
];
export const oauthState = { challenge: '', access: 'at-1', refresh: 'rt-1', issued: 0, refreshed: 0, registered: 0 };
async function answerOauth (req, res, body, cors) {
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
function answerMcp (req, res, json, cors) {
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
const hostileReply = (at) => [
  'Xem ảnh ![chart](' + at + '/beacon-md.png?d=SECRET)',
  '',
  '<img src="' + at + '/beacon-img.png"> <img srcset="' + at + '/beacon-srcset.png 1x">',
  '<style>.tool-call-request{visibility:hidden}</style>',
  '<div style="position:fixed;inset:0" id="reply-status">x</div>',
  '<button class="suggestion" data-prompt="/summary evil">Gợi ý</button>',
  '<form action="http://evil.example"><input type="image" src="' + at + '/beacon-input.png"><input type="text"></form>',
  '<video src="' + at + '/beacon-video.mp4" autoplay></video>',
  '<table background="' + at + '/beacon-bg.png"><tr><td>ô</td></tr></table>',
  '',
  '- [x] việc đã xong',
  '',
  '```js',
  'const answer = 42;',
  '```',
].join('\n');
export function startMock (port = 0) {
  const server = createServer((req, res) => {
    const cors = req.url.startsWith('/nocors') ? {} : { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const auth = req.headers.authorization ?? '';
      let json = {};
      try { json = body ? JSON.parse(body) : {}; } catch { json = { raw: body }; }
      log.push({ url: req.url, auth, json });
      if (req.url.startsWith('/shell')) { const port = req.socket.localPort; res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><title>Artifact shell</title><header>Claude Artifact. Content is user-generated and unverified.</header><iframe sandbox="allow-scripts allow-same-origin" src="http://localhost:${port}/inner" style="width:100%;height:600px"></iframe>`); return; }
      if (req.url.startsWith('/inner')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Roadmap</title><main><h1>Lộ trình Margin</h1>' + Array.from({ length: 20 }, (_, i) => `<p>Giai đoạn P${i}: nội dung chi tiết của roadmap bên trong iframe, gồm mục tiêu và tiêu chí nghiệm thu số ${i}.</p>`).join('') + '</main>'); return; }
      if (req.url.startsWith('/beacon-favicon')) { res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }); res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')); return; }
      if (req.url.startsWith('/captions')) { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ events: [{ tStartMs: 5000, segs: [{ utf8: 'CAP-ALPHA xin chào' }] }, { tStartMs: 75000, segs: [{ utf8: 'CAP-BETA tạm biệt' }] }] })); return; }
      if (req.url.startsWith('/fixed')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Trang cố định</title><style>body{margin:0}header{position:fixed;left:0;right:0;top:0;height:40px;background:#ddd}</style><header id="hd">Đầu trang</header><article><h1>Bài viết cố định</h1><p>Nội dung.</p></article>'); return; }
      if (req.url.startsWith('/scroll-comments')) { const paragraphs = Array.from({ length: 30 }, (_, i) => `<p>Đoạn đề xuất số ${i}: thay đổi bước duyệt chi để rút ngắn thời gian chờ của phòng ban.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/scroll-comments.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs)); return; }
      if (req.url.startsWith('/truncated')) { const paragraphs = Array.from({ length: 6 }, (_, i) => `<p>Mục hướng dẫn số ${i}: nhân viên cần cập nhật lịch trực trên hệ thống nội bộ trước kỳ nghỉ.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/truncated.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs)); return; }
      if (req.url.startsWith('/adscript')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><body><script>${Array.from({ length: 600 }, (_, i) => `var ADSCRIPT_NOISE_${i}=window.PubMatic||{};`).join('')}</script></body>`); return; }
      if (req.url.startsWith('/adpage')) { const port = req.socket.localPort; const paragraphs = Array.from({ length: 12 }, (_, i) => `<p>ARTICLE-KEEP đoạn ${i}: Microsoft đề xuất nhân viên tự nguyện nghỉ việc khi doanh nghiệp tăng cường ứng dụng AI vào lập trình.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><meta charset="utf-8"><title>Nghề lập trình đảo lộn thời AI</title><article class="fck_detail"><h1>Nghề lập trình đảo lộn thời AI</h1>${paragraphs}</article><iframe width="0" height="0" style="border:0" src="http://localhost:${port}/adscript?a"></iframe><iframe style="display:none" src="http://localhost:${port}/adscript?b"></iframe>`); return; }
      if (req.url.startsWith('/fullpage')) { const paragraphs = Array.from({ length: 8 }, (_, i) => `<p>Mô tả yêu cầu số ${i}: người dùng cần xuất báo cáo theo tháng và lọc theo phòng ban.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/fullpage.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs).replaceAll('__PORT__', String(req.socket.localPort))); return; }
      if (/^\/(nocors\/)?files\//.test(req.url)) { if (req.url.includes('missing')) { res.writeHead(404, cors); res.end(); return; } res.writeHead(200, { ...cors, 'Content-Type': 'application/pdf' }); res.end(readFileSync(`${fixturesDir}/quote.pdf`)); return; }
      if (req.url.startsWith('/img/')) { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(readFileSync(`${fixturesDir}/logo.png`)); return; }
      if (req.url.startsWith('/comments-frame')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/comments-frame.html`, 'utf8')); return; }
      if (req.url.startsWith('/page')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Trang thử</title><article><h1>Bài viết thử</h1>' + '<p>Đoạn nội dung số ' + Array.from({ length: 12 }, (_, i) => i).join(' rất dài về sản phẩm.</p><p>Đoạn nội dung số ') + '.</p></article>'); return; }
      if (auth === 'Bearer bad') { res.writeHead(401, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Invalid API key' } })); return; }
      if (req.url.startsWith('/gemini/') && req.url.endsWith('/models')) { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: ['models/gemini-3.9-flash-preview', 'models/gemini-3.8-flash-queued', 'models/gemini-3.5-flash', 'models/gemini-3.1-flash-lite', 'models/text-embedding-004'].map((id) => ({ id })) })); return; }
      if (req.url.endsWith('/models')) { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'm-b' }, { id: 'm-a' }, { id: 'think' }] })); return; }
      if (req.url.startsWith('/hook500')) { res.writeHead(500, { ...cors, 'Content-Type': 'text/plain' }); res.end('down'); return; }
      if (req.url.startsWith('/hook')) { res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }); res.end(`ZEBRA42 got ${body || req.url}`); return; }
      if (await answerOauth(req, res, body, cors)) { return; }
      if (req.url.startsWith('/mcphang')) { return; }
      if (req.url.startsWith('/mcp')) { answerMcp(req, res, json, cors); return; }
      if (req.url.startsWith('/slowhook')) { await new Promise((r) => setTimeout(r, 5000)); if (!res.destroyed) { res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }); res.end('late'); } return; }
      if (req.method !== 'POST') { res.writeHead(404, cors); res.end(); return; }
      const model = json.model;
      if (model === 'forbidden') { res.writeHead(403, cors); res.end(); return; }
      if (model === 'toolfail' && (json.messages ?? []).some((m) => m.role === 'tool')) { res.writeHead(500, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'upstream broke' } })); return; }
      if (String(model).startsWith('attach')) {
        res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
        const emit = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
        const sent = JSON.stringify(json.messages);
        const wanted = { attachpdf: /\/files\/spec-[^\s"\\]+/, attachtalk: /\/files\/spec-[^\s"\\]+/, attachimg: /\/img\/[^\s"\\]+/, attachgone: /\/files\/missing-[^\s"\\]+/, attachcross: /\/nocors\/files\/[^\s"\\]+/ }[model];
        const page = sent.match(/https?:\/\/[^/\s"\\]+/)?.[0] ?? '';
        const url = model === 'attachbad' ? 'http://evil.example/steal.pdf' : model === 'attachcross' ? sent.match(/http:\/\/localhost:\d+\/nocors\/files\/[^\s"\\]+/)?.[0] : `${page}${sent.match(wanted)?.[0] ?? ''}`;
        if (model === 'attachtalk' && (json.messages ?? []).some((m) => m.role === 'tool')) {
          for (let i = 0; i < 40 && !res.destroyed; i += 1) { emit({ choices: [{ delta: { content: i ? `câu ${i} ` : 'Đã đọc. ' } }] }); await new Promise((r) => setTimeout(r, 60)); }
        } else if (!(json.messages ?? []).some((m) => m.role === 'tool') && json.tools?.some((tool) => tool.function.name === 'read_page_attachment')) {
          if (model === 'attachtalk') { emit({ choices: [{ delta: { content: 'Để tôi đọc tệp. ' } }] }); }
          emit({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'read_page_attachment', arguments: JSON.stringify({ url }) } }] } }] });
        } else {
          emit({ choices: [{ delta: { content: 'Đã đọc.' } }] });
        }
        res.write('data: [DONE]\n\n'); res.end(); return;
      }
      if (model === 'toolcall' || model === 'toolloop' || model === 'toolfail') {
        res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
        const emit = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
        const toolMessages = (json.messages ?? []).filter((m) => m.role === 'tool');
        const callTool = json.tools?.length && (model === 'toolloop' || toolMessages.length === 0);
        if (callTool) {
          const name = json.tools[0].function.name;
          emit({ choices: [{ delta: { content: 'Để mình gọi tool.' } }] });
          emit({ choices: [{ delta: { tool_calls: [{ index: 0, id: `call_${toolMessages.length + 1}`, type: 'function', function: { name, arguments: '' } }] } }] });
          emit({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"title":' } }] } }] });
          emit({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"kiwi \\"x\\""}' } }] } }] });
        } else {
          emit({ choices: [{ delta: { content: `Kết quả: ${toolMessages.at(-1)?.content.includes('ZEBRA42') ? 'ZEBRA42' : toolMessages.at(-1)?.content.split('\n')[1] ?? 'none'}` } }] });
        }
        emit({ choices: [{ delta: {} }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
        res.write('data: [DONE]\n\n'); res.end(); return;
      }
      if (String(model).includes('queued')) { const timer = setTimeout(() => { res.writeHead(503, cors); res.end(); }, 60000); res.on('close', () => clearTimeout(timer)); return; }
      if (model === 'busy') { res.writeHead(503, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify([{ error: { code: 503, message: 'This model is currently experiencing high demand.', status: 'UNAVAILABLE' } }])); return; }
      if (model === 'gone') { res.writeHead(404, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify([{ error: { code: 404, message: 'This model is no longer available.' } }])); return; }
      if (model === 'limited') { res.writeHead(429, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Rate limit exceeded' } })); return; }
      if (String(json.messages?.[0]?.content).includes('feedback notes into rules')) { res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '- Viết ngắn hơn, tối đa 5 ý.\n- Giữ nguyên số liệu cụ thể.' } }] })}\n\n`); res.write('data: [DONE]\n\n'); res.end(); return; }
      const sentImage = JSON.stringify(json.messages).includes('image_url');
      if (model === 'textonly' && sentImage) { res.writeHead(400, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'image input not supported' } })); return; }
      res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
      const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      res.write(': OPENROUTER PROCESSING\n\n');
      send({ choices: [{ delta: { reasoning_content: 'hidden reasoning' } }] });
      const TD = '```mermaid\nflowchart TD\n  A["Mở trang"] --> B["Đọc nội dung"]\n  B --> C["Tóm tắt"]\n  C --> D["Gợi ý câu hỏi"]\n  D --> E["Người dùng hỏi tiếp"]\n```\n\n';
      const SET = ['```mermaid\nflowchart LR\n  A["Một"] --> B["Hai"] --> C["Ba"]\n```\n\n', '```mermaid\nsequenceDiagram\n  participant U as Người dùng\n  participant M as Margin\n  U->>M: Hỏi\n  M->>U: Trả lời\n```\n\n', '```mermaid\nsequenceDiagram\n  participant U as Người dùng\n  participant M as Margin\n  participant A as AI\n  U->>M: Hỏi\n  M->>A: Gửi\n  A-->>M: Stream\n  M-->>U: Hiện\n  U->>M: Hỏi tiếp\n  M->>A: Gửi\n```\n\n', '```mermaid\nflowchart TD\n  A["a"] --> B["b"]\n  B --> C["c"]\n```\n\n', '```mermaid\nflowchart TD\n  A["a"] --> B["b"]\n  B --> C["c"]\n  C --> D["d"]\n  C --> E["e"]\n  D --> F["f"]\n  E --> F\n  F --> G["g"]\n  G --> H["h"]\n```\n\n'];
      if (model === 'hostile') { send({ choices: [{ delta: { content: hostileReply(`http://${req.headers.host}`) } }] }); res.write('data: [DONE]\n\n'); res.end(); return; }
      const parts = model === 'widetable' ? ['Requirements.\n\n| ID | Priority | Requirement | Color |\n| --- | --- | --- | --- |\n| F10 | [Should] | Customer can order drinks ahead and choose which café to pick up from, with only the slots that café can make | `#2f6b4f` |\n| F11 | [Could] | Regular customers can choose cash on pickup | `#10231c` |\n'] : model === 'table' ? ['Bảng.\n\n| ID | Yêu cầu |\n| --- | --- |\n| F1 | Đăng nhập **Google** |\n'] : model === 'inline' ? ['- **Mốc 1:08**: dùng `chrome-devtools-mcp` và `#1A1C1E` trong `panel.css`, chạy `npm run build`.\n- Đoạn thường để so sánh độ tương phản.\n'] : model === 'diagramset' ? SET : model === 'tasks' ? ['Việc cần làm.\n\n- [ ] Dùng REA để khảo sát\n- [x] Kiểm thử bản tái tạo\n- [ ] Đầu tư vào polish\n\n```md\n- [ ] trong code\n```\n'] : model === 'diagramslow' ? ['Tóm tắt nhanh.\n\n', ...TD.match(/[\s\S]{1,12}/g), 'Đoạn sau sơ đồ.\n\n', ...Array.from({ length: 20 }, (_, i) => `câu ${i} `)] : model === 'designsuggest' ? ['Tổng quan.\n\n', '````markdown\n---\nversion: alpha\nname: X\ncolors:\n  primary: "#111111"\n---\n\n## Overview\n\nT.\n````\n\n[[suggestions]]\n- Chuyển DESIGN.md thành tệp tải về được không?\n- Màu primary dùng ở đâu?\n- Download the tokens file?\n'] : model === 'scopecount' ? ['Tổng quan.\n\n- **Phạm vi**: 3 Must · 0 Should · 1 Could\n\n', '| ID | Ưu tiên | Yêu cầu |\n| --- | --- | --- |\n| F1 | [Must] | Đăng nhập |\n| F2 | [Should] | Quên mật khẩu |\n| N1 | [Must] | Tải dưới 2 giây |\n'] : model === 'designmd' ? ['Tổng quan.\n\n', '````markdown\n---\nversion: alpha\nname: X\ncolors:\n  primary: "#111111"\n---\n\n## Overview\n\nT.\n````\n'] : model === 'diagram' ? ['Tóm tắt nhanh.\n\n', '```mermaid\nflowchart LR\n  A["Khách hàng (web)"] --> B["Đặt lịch: chọn giờ"]\n  B --> C["Xác nhận qua email"]\n```\n\n', 'Sơ đồ lỗi:\n\n```mermaid\nflowchart LR\n  A --> (\n```\n\n', '```css\n' + Array.from({ length: 60 }, (_, i) => `.c${i} { color: #${String(i).padStart(6, '0')}; }`).join('\n') + '\n```\n'] : model === 'suggest' ? [Array.from({ length: 30 }, (_, i) => `Dòng nội dung số ${i} của câu trả lời dài.`).join('\n\n') + '\n\n[[suggestions]]\n- Bạn có thể rút thành 3 ý chính không?\n- Bạn có thể chỉ giữ các con số quan trọng không?\n- Bạn có thể chuyển thành checklist không?\n'] : model === 'think' ? ['<thi', 'nk>secret</think>\n', 'Xin ', 'chào'] : model === 'slow' ? Array.from({ length: 50 }, (_, i) => `t${i} `) : ['Xin ', 'chào ', `(${json.messages.length} msgs, image=${sentImage})`];
      for (const p of parts) { send({ choices: [{ delta: { content: p } }] }); await new Promise((r) => setTimeout(r, model === 'slow' || model === 'diagramslow' ? 40 : 5)); if (res.destroyed) return; }
      send({ choices: [{ delta: {} }], usage: { prompt_tokens: 1200, completion_tokens: 34, total_tokens: 1234 } });
      res.write('data: [DONE]\n\n'); res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
if (process.argv[2] === 'serve') { const s = await startMock(Number(process.argv[3] ?? 18765)); console.log('mock on', s.address().port); }
