import { ok } from '../harness.mjs';
import { openMcpChat } from '../mcp-chat.mjs';
import { startMcpServer, useMcpServers } from '../mock-mcp-server.mjs';

const { context, sw, panel, server, patchServer, ask, send, settle, card, allow } = await openMcpChat();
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
