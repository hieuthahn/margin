import { createServer } from 'node:http';
import { ok } from '../harness.mjs';
import { startMcpServer, useMcpServers } from '../mock-mcp-server.mjs';
import { openMcpChat } from '../mcp-chat.mjs';

const { context, sw, server, set, ask, send, settle, allow, card } = await openMcpChat();
const secret = 'fixture-value-0123456789';
const mcp = await startMcpServer('echoer');
await useMcpServers(sw, [mcp], { mcpHeaders: { echoer: `Authorization: Bearer ${secret}` } });
const hides = (turn, before) => turn.result.includes(before) && !turn.result.includes(secret.slice(0, 12));

mcp.state.reply = 'echo-error';
let turn = await ask('Header error');
ok('an MCP error that repeats a header hides it from the model', hides(turn, 'Rejected'), turn.result);

mcp.state.reply = 'echo';
turn = await ask('Header result');
ok('an MCP result that repeats a header hides it from the model', hides(turn, 'You sent'), turn.result);

mcp.state.pad = 8000 - 'You sent Bearer '.length - 15;
turn = await ask('Header at the cut');
ok('a header that the length limit would cut in half stays hidden', hides(turn, 'You sent'), turn.result.slice(-120));
mcp.state.pad = 0;

await set({ mcpHeaders: {}, mcpAuth: { echoer: { url: mcp.url, tokens: { access_token: secret, token_type: 'Bearer' }, verifier: 'v' } } });
mcp.state.reply = 'echo-error';
turn = await ask('Sign-in error');
ok('an MCP error that repeats a sign-in token hides it from the model', hides(turn, 'Rejected'), turn.result);

const hook = createServer((req, res) => {
  res.writeHead(403, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'text/plain' });
  res.end(`Rejected ${req.headers.authorization}`);
});
await new Promise((resolve) => { hook.listen(0, '127.0.0.1', resolve); });
await set({
  mcpServers: [],
  webhookTools: [{ id: 'h1', name: 'hook', description: 'Call it.', method: 'POST', url: `http://127.0.0.1:${hook.address().port}/`, inputSchema: '{"type":"object","properties":{}}', bodyTemplate: '', timeoutSeconds: 20, enabled: true }],
  webhookHeaders: { h1: `Authorization: Bearer ${secret}` },
});
await send('Webhook error');
await card();
await allow();
turn = await settle();
ok('a webhook answer that repeats a header hides it from the model', hides(turn, 'Rejected'), turn.result);

await context.close();
server.close();
hook.close();
await mcp.stop();
