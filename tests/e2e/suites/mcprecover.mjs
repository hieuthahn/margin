import { ok } from '../harness.mjs';
import { openMcpChat } from '../mcp-chat.mjs';
import { mcpTool, startMcpServer, useMcpServers } from '../mock-mcp-server.mjs';

const { context, sw, panel, server, patchServer, ask, send, settle, card, allow, askAfterList } = await openMcpChat();
const mcp = await startMcpServer('back', { sessions: new Set() });
await useMcpServers(sw, [mcp]);
const { state } = mcp;
const says = (turn) => turn.result.includes('back answered');

await ask('warm');
for (const status of [404, 400]) {
  state.lostSession = status;
  state.sessions.clear();
  const turn = await ask(`expired ${status}`);
  ok(`a session expired with ${status} between turns recovers in the same turn`, says(turn), JSON.stringify(turn));
}
await mcp.stop();
state.sessions.clear();
await mcp.start();
let turn = await ask('restarted');
ok('a restarted server recovers in the same turn', says(turn), JSON.stringify(turn));

const readAfterList = async (label, change, expected, runs) => {
  const ran = state.ran.length;
  const next = await askAfterList(label, change);
  ok(label, expected(next) && state.ran.length === ran + runs, `${state.ran.length - ran} runs ${JSON.stringify(next)}`);
};
for (const status of [404, 400]) {
  await readAfterList(`a read whose session expired with ${status} after the list runs once on a new session`, () => { state.lostSession = status; state.sessions.clear(); }, says, 1);
}
await readAfterList('a read after a restart since the list runs once', async () => { await mcp.stop(); state.sessions.clear(); await mcp.start(); }, says, 1);
const { tools } = state;
await readAfterList('a read whose tool changed with the lost session does not run', () => { state.sessions.clear(); state.tools = [mcpTool('look', 'Changed.')]; }, (next) => next.result.includes('did not run it'), 0);
state.tools = tools;
await readAfterList('a read cut after it ran is not repeated', () => { state.reply = 'cut-json'; }, (next) => next.result.includes('The call failed'), 1);
state.reply = 'json';

await patchServer({ readTools: [], actionTools: ['look'] });
const duringCard = async (label, change, expected) => {
  const ran = state.ran.length;
  await send(label);
  await card();
  await change();
  await allow();
  const next = await settle();
  ok(label, expected(next) && state.ran.length === ran + 1, `${state.ran.length - ran} runs ${JSON.stringify(next)}`);
};
await duringCard('a session that expired before the call recovers and runs the action once', () => state.sessions.clear(), says);
await duringCard('a server restarted before the call recovers and runs the action once', async () => { await mcp.stop(); state.sessions.clear(); await mcp.start(); }, says);
const beforeCalls = mcp.count('tools/call');
await send('action loses its session on the call');
await card();
state.onRequest = ({ method }) => method === 'tools/call' && state.sessions.clear();
await allow();
turn = await settle();
state.onRequest = () => {};
ok('an action refused on the call itself is not sent again', turn.result.includes('The call failed') && mcp.count('tools/call') === beforeCalls + 1, JSON.stringify(turn));
await duringCard('an action cut after it ran is not repeated', () => { state.reply = 'cut-json'; }, (next) => next.result.includes('The call failed'));
state.reply = 'json';
await patchServer({ readTools: ['look'], actionTools: [] });

await mcp.stop();
turn = await ask('server off');
ok('a stopped server is reported', turn.notes.includes('Không kết nối được MCP server back') && !turn.offered.length, turn.notes);
turn = await ask('still off');
ok('a stopped server is reported again on the next turn', turn.notes.includes('Không kết nối được MCP server back'), turn.notes);
state.sessions.clear();
await mcp.start();
turn = await ask('server on');
ok('the turn after the server starts uses it', says(turn), JSON.stringify(turn));

state.hang = true;
turn = await ask('hanging');
ok('a hanging server is reported within the turn timeout', turn.took < 9000 && turn.notes.includes('Không kết nối được MCP server back'), `${turn.took} ms ${turn.notes}`);
turn = await ask('still hanging');
ok('a server that still hangs costs the next turn far less than the full timeout', turn.took < 2500 && turn.notes.includes('Không kết nối được MCP server back'), `${turn.took} ms ${turn.notes}`);
state.hang = false;
state.delay = 400;
turn = await ask('answers again');
ok('the turn after a hanging server answers uses it', says(turn), JSON.stringify(turn));
state.hang = true;
await ask('hanging again');
state.hang = false;
state.delay = 1300;
await ask('slow');
await new Promise((resolve) => setTimeout(resolve, 6000));
turn = await ask('slow but there');
ok('a server slower than the short wait is used once it has answered', says(turn), JSON.stringify(turn));
state.delay = 0;

await patchServer({ url: `${mcp.url}3` });
await sw.evaluate(async (url) => {
  const { mcpApproved } = await chrome.storage.local.get('mcpApproved');
  await chrome.storage.local.set({ mcpApproved: { back: { ...mcpApproved.back, url } } });
}, `${mcp.url}3`);
state.hang = true;
const seen = state.log.length;
await send('stop connecting');
while (state.log.length === seen) {
  await new Promise((resolve) => setTimeout(resolve, 20));
}
const stoppedAt = Date.now();
await panel.click('#send');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 8000 });
ok('Stop during the connect returns at once', Date.now() - stoppedAt < 1000, `${Date.now() - stoppedAt} ms`);
state.hang = false;
turn = await ask('after stop');
ok('the turn after a stopped connect uses the server', says(turn), JSON.stringify(turn));

await context.close(); server.close(); await mcp.stop();

globalThis.chrome = { runtime: { id: 'test', getManifest: () => ({ version: '1' }) }, storage: { onChanged: { addListener: () => {} }, local: { get: async () => ({ mcpApproved: { many: many.approval() } }) } } };
const many = await startMcpServer('many', { sessions: new Set() });
const { openMcpSession } = await import('../../../src/mcp-tools.js');
const session = await openMcpSession([many.stored], {}, { allowActions: false, signal: new AbortController().signal });
const call = () => session.call(session.tools[0], {}).then(({ text }) => text, (error) => error.message);
many.state.sessions.clear();
const texts = await Promise.all(Array.from({ length: 6 }, call));
ok('six reads that lose their session together share one new session', texts.every((text) => text.includes('many answered')) && many.count('initialize') === 2 && many.state.ran.length === 6, `${many.count('initialize')} ${texts}`);
many.state.reply = 'resume';
const slow = call();
while (many.state.ran.length < 7) {
  await new Promise((resolve) => setTimeout(resolve, 2));
}
const { pending } = many.state;
many.state.onRequest = ({ method }) => { many.state.pending = method ? many.state.pending : pending; };
Object.assign(many.state, { reply: 'json' }).sessions.clear();
const quick = await call();
ok('a read that reconnects does not cut another one in flight', quick.includes('many answered') && (await slow).includes('many answered'), `${quick} | ${await slow}`);
await session.close(); await many.stop();
process.exit();
