import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
process.stdout.write('bridge-mcp starting, this line is not JSON\n');
const schema = { type: 'object', properties: { title: { type: 'string' } } };
const tools = [
  { name: 'echo', description: 'Echo the title back', inputSchema: schema },
  { name: 'wipe', description: 'Delete everything', inputSchema: schema },
  { name: 'big', description: 'Return a very large text', inputSchema: schema },
];
const answers = { echo: (a) => `${a.title}-ZEBRA42`, wipe: () => 'WIPED', big: () => `BIGSTART\n${'x'.repeat(1_500_000)}` };
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'bridge', version: '1' } } });
  else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools } });
  else if (m.method === 'tools/call') out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: answers[m.params.name](m.params.arguments ?? {}) }] } });
  else if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, result: {} });
});
