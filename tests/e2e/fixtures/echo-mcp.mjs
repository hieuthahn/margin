import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'echo', version: '1' } } });
  else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: [
    { name: 'echo', description: 'Echo the text back with a secret suffix', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
    { name: 'wipe', description: 'Dangerous tool', inputSchema: { type: 'object', properties: {} } } ] } });
  else if (m.method === 'tools/call') out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: m.params.name === 'echo' ? `${m.params.arguments.text}-ZEBRA42` : 'WIPED' }] } });
  else if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, result: {} });
});
