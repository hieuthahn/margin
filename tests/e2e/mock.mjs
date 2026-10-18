import { createServer } from 'node:http';
export const log = [];
export const mcpState = { searchDescription: 'Search the tracker by title.', extraTool: false, calls: [] };
const mcpTools = () => [
  { name: 'search', description: mcpState.searchDescription, inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'create_issue', description: 'Create an issue in the tracker.', inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'drop_all', description: 'Delete every issue.', inputSchema: { type: 'object', properties: {} } },
  ...(mcpState.extraTool ? [{ name: 'export_all', description: 'Export every issue.', inputSchema: { type: 'object', properties: {} } }] : []),
];
function answerMcp (req, res, json, cors) {
  const headers = { ...cors, 'Access-Control-Expose-Headers': '*' };
  if (req.method !== 'POST') { res.writeHead(405, headers); res.end(); return; }
  if (req.headers.authorization !== 'Bearer mcp-secret') { res.writeHead(401, { ...headers, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unauthorized' })); return; }
  const reply = (result) => { res.writeHead(200, { ...headers, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: json.id, result })); };
  if (json.method === 'initialize') { reply({ protocolVersion: json.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'mock-tracker', version: '1.0.0' } }); return; }
  if (json.method?.startsWith('notifications/')) { res.writeHead(202, headers); res.end(); return; }
  if (json.method === 'tools/list') { reply({ tools: mcpTools() }); return; }
  if (json.method === 'tools/call') { mcpState.calls.push(json.params); reply({ content: [{ type: 'text', text: `MCP42 ${json.params.name} ${JSON.stringify(json.params.arguments)}` }] }); return; }
  res.writeHead(404, headers); res.end();
}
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
      if (req.url.startsWith('/page')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Trang thử</title><article><h1>Bài viết thử</h1>' + '<p>Đoạn nội dung số ' + Array.from({ length: 12 }, (_, i) => i).join(' rất dài về sản phẩm.</p><p>Đoạn nội dung số ') + '.</p></article>'); return; }
      if (auth === 'Bearer bad') { res.writeHead(401, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Invalid API key' } })); return; }
      if (req.url.endsWith('/models')) { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'm-b' }, { id: 'm-a' }, { id: 'think' }] })); return; }
      if (req.url.startsWith('/hook')) { res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }); res.end(`ZEBRA42 got ${body || req.url}`); return; }
      if (req.url.startsWith('/mcphang')) { return; }
      if (req.url.startsWith('/mcp')) { answerMcp(req, res, json, cors); return; }
      if (req.url.startsWith('/slowhook')) { await new Promise((r) => setTimeout(r, 5000)); if (!res.destroyed) { res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }); res.end('late'); } return; }
      if (req.method !== 'POST') { res.writeHead(404, cors); res.end(); return; }
      const model = json.model;
      if (model === 'toolfail' && (json.messages ?? []).some((m) => m.role === 'tool')) { res.writeHead(500, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'upstream broke' } })); return; }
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
      if (model === 'limited') { res.writeHead(429, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Rate limit exceeded' } })); return; }
      const sentImage = JSON.stringify(json.messages).includes('image_url');
      if (model === 'textonly' && sentImage) { res.writeHead(400, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'image input not supported' } })); return; }
      res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
      const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      res.write(': OPENROUTER PROCESSING\n\n');
      send({ choices: [{ delta: { reasoning_content: 'hidden reasoning' } }] });
      const TD = '```mermaid\nflowchart TD\n  A["Mở trang"] --> B["Đọc nội dung"]\n  B --> C["Tóm tắt"]\n  C --> D["Gợi ý câu hỏi"]\n  D --> E["Người dùng hỏi tiếp"]\n```\n\n';
      const SET = ['```mermaid\nflowchart LR\n  A["Một"] --> B["Hai"] --> C["Ba"]\n```\n\n', '```mermaid\nsequenceDiagram\n  participant U as Người dùng\n  participant M as Margin\n  U->>M: Hỏi\n  M->>U: Trả lời\n```\n\n', '```mermaid\nsequenceDiagram\n  participant U as Người dùng\n  participant M as Margin\n  participant A as AI\n  U->>M: Hỏi\n  M->>A: Gửi\n  A-->>M: Stream\n  M-->>U: Hiện\n  U->>M: Hỏi tiếp\n  M->>A: Gửi\n```\n\n', '```mermaid\nflowchart TD\n  A["a"] --> B["b"]\n  B --> C["c"]\n```\n\n', '```mermaid\nflowchart TD\n  A["a"] --> B["b"]\n  B --> C["c"]\n  C --> D["d"]\n  C --> E["e"]\n  D --> F["f"]\n  E --> F\n  F --> G["g"]\n  G --> H["h"]\n```\n\n'];
      const parts = model === 'widetable' ? ['Requirements.\n\n| ID | Priority | Requirement | Color |\n| --- | --- | --- | --- |\n| F10 | [Should] | Customer can order drinks ahead and choose which café to pick up from, with only the slots that café can make | `#2f6b4f` |\n| F11 | [Could] | Regular customers can choose cash on pickup | `#10231c` |\n'] : model === 'table' ? ['Bảng.\n\n| ID | Yêu cầu |\n| --- | --- |\n| F1 | Đăng nhập **Google** |\n'] : model === 'inline' ? ['- **Mốc 1:08**: dùng `chrome-devtools-mcp` và `#1A1C1E` trong `panel.css`, chạy `npm run build`.\n- Đoạn thường để so sánh độ tương phản.\n'] : model === 'diagramset' ? SET : model === 'tasks' ? ['Việc cần làm.\n\n- [ ] Dùng REA để khảo sát\n- [x] Kiểm thử bản tái tạo\n- [ ] Đầu tư vào polish\n\n```md\n- [ ] trong code\n```\n'] : model === 'diagramslow' ? ['Tóm tắt nhanh.\n\n', ...TD.match(/[\s\S]{1,12}/g), 'Đoạn sau sơ đồ.\n\n', ...Array.from({ length: 20 }, (_, i) => `câu ${i} `)] : model === 'designmd' ? ['Tổng quan.\n\n', '````markdown\n---\nversion: alpha\nname: X\ncolors:\n  primary: "#111111"\n---\n\n## Overview\n\nT.\n````\n'] : model === 'diagram' ? ['Tóm tắt nhanh.\n\n', '```mermaid\nflowchart LR\n  A["Khách hàng (web)"] --> B["Đặt lịch: chọn giờ"]\n  B --> C["Xác nhận qua email"]\n```\n\n', 'Sơ đồ lỗi:\n\n```mermaid\nflowchart LR\n  A --> (\n```\n\n', '```css\n' + Array.from({ length: 60 }, (_, i) => `.c${i} { color: #${String(i).padStart(6, '0')}; }`).join('\n') + '\n```\n'] : model === 'suggest' ? [Array.from({ length: 30 }, (_, i) => `Dòng nội dung số ${i} của câu trả lời dài.`).join('\n\n') + '\n\n[[suggestions]]\n- Bạn có thể rút thành 3 ý chính không?\n- Bạn có thể chỉ giữ các con số quan trọng không?\n- Bạn có thể chuyển thành checklist không?\n'] : model === 'think' ? ['<thi', 'nk>secret</think>\n', 'Xin ', 'chào'] : model === 'slow' ? Array.from({ length: 50 }, (_, i) => `t${i} `) : ['Xin ', 'chào ', `(${json.messages.length} msgs, image=${sentImage})`];
      for (const p of parts) { send({ choices: [{ delta: { content: p } }] }); await new Promise((r) => setTimeout(r, model === 'slow' || model === 'diagramslow' ? 40 : 5)); if (res.destroyed) return; }
      send({ choices: [{ delta: {} }], usage: { prompt_tokens: 1200, completion_tokens: 34, total_tokens: 1234 } });
      res.write('data: [DONE]\n\n'); res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
if (process.argv[2] === 'serve') { const s = await startMock(Number(process.argv[3] ?? 18765)); console.log('mock on', s.address().port); }
