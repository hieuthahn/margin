import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { failCutRequests } from '../../../src/mcp-stream.js';
import { setup, ok } from '../harness.mjs';
import { startMcpServer, useMcpServers } from '../mock-mcp-server.mjs';

const { context, sw, panel, server, chats } = await setup({ model: 'toolcall' });
const mcp = await startMcpServer('cut');
await useMcpServers(sw, [mcp]);

const ask = async (reply) => {
  mcp.state.reply = reply;
  mcp.state.ran.length = 0;
  await panel.click('#new-chat');
  await panel.waitForFunction(() => !document.querySelector('.message.assistant'));
  const from = chats().length;
  await panel.fill('#prompt', reply);
  const startedAt = Date.now();
  await panel.press('#prompt', 'Enter');
  const done = await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 }).then(() => true, () => false);
  const result = chats().slice(from).at(-1)?.json.messages.find((message) => message.role === 'tool')?.content ?? '';
  if (!done) {
    await panel.click('#send');
    await panel.waitForFunction(() => !document.body.classList.contains('busy'));
  }

  return { done, result, took: Date.now() - startedAt, ran: mcp.state.ran.length };
};

const json = await ask('json');
ok('a JSON reply reaches the model', json.result.includes('cut answered 1') && json.ran === 1, JSON.stringify(json));
const sse = await ask('sse');
ok('a stream that answers and then closes reaches the model once', sse.result.includes('cut answered 1') && sse.ran === 1, JSON.stringify(sse));
const resume = await ask('resume');
const resumed = mcp.state.log.filter((entry) => entry.resume === 'e1').length;
ok('a server that can resume gets its reconnect and answers', resume.result.includes('cut answered 1') && resume.ran === 1 && resumed === 1, JSON.stringify({ ...resume, resumed }));
const cutJson = await ask('cut-json');
ok('a cut JSON reply fails the call', cutJson.result.includes('The call failed') && cutJson.ran === 1, JSON.stringify(cutJson));
for (const reply of ['cut', 'cut-clean']) {
  const lost = await ask(reply);
  ok(`${reply}: the call fails without the 60 second wait`, lost.done && lost.took < 5000 && lost.result.includes('closed the connection before it answered'), JSON.stringify(lost));
  ok(`${reply}: the tool runs once`, lost.ran === 1, String(lost.ran));
}

const errors = [];
const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: 'auto' } });
client.onerror = (error) => errors.push(error.message);
await client.connect(failCutRequests(new StreamableHTTPClientTransport(new URL(mcp.url))));
for (const reply of ['json', 'sse', 'resume']) {
  mcp.state.reply = reply;
  await client.callTool({ name: 'look', arguments: {} });
}
await new Promise((resolve) => setTimeout(resolve, 200));
ok('an answered call gets no second reply', !errors.some((message) => message.includes('unknown message ID')), errors.join(' | '));
mcp.state.reply = 'cut';
const parallel = await Promise.allSettled([client.callTool({ name: 'look', arguments: {} }), client.callTool({ name: 'look', arguments: {} })]);
ok('each cut call fails with its own error', parallel.every((call) => call.reason?.message.includes('The tool may still have run')), parallel.map((call) => call.reason?.message).join(' | '));
await client.close();
await context.close(); server.close(); await mcp.stop();
