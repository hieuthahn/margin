import { setup, ok, log } from '../harness.mjs';
const { context, sw, panel, server, port } = await setup();
const base = `http://127.0.0.1:${port}`;
const calls = [];
let mode = 'once';
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const toolTurn = (n) => [
  { type: 'message_start', message: { id: `msg_${n}`, type: 'message', role: 'assistant', content: [], usage: { input_tokens: 100, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'need a ticket' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: `sig-${n}` } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Mình gọi tool.' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: `toolu_${n}`, name: 'create_ticket', input: {} } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"title": "ki' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'wi"}' } },
  { type: 'content_block_stop', index: 2 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } },
  { type: 'message_stop' },
];
const textTurn = (text) => [
  { type: 'message_start', message: { id: 'msg_t', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 100, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
  { type: 'message_stop' },
];
await context.route('https://api.anthropic.com/**', async (route) => {
  const body = JSON.parse(route.request().postData() ?? '{}');
  calls.push(body);
  const results = body.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_result');
  const wantsTool = body.tools?.length && body.tool_choice?.type !== 'none' && (mode === 'loop' || results.length === 0);
  const events = wantsTool ? toolTurn(results.length + 1) : textTurn(`Kết quả: ${results.at(-1)?.content.includes('ZEBRA42') ? 'ZEBRA42' : 'none'}`);
  return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse(events) });
});
await sw.evaluate((hook) => chrome.storage.local.set({
  providers: [{ id: 'an', preset: 'anthropic', label: 'Anthropic API (Claude)', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-opus-5-5', models: ['claude-opus-5-5'] }],
  providerChain: [{ id: 'an', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { an: 'sk-ant-test' },
  webhookTools: [{ id: 'h1', name: 'create_ticket', description: 'Create a ticket.', inputSchema: '{"type":"object","properties":{"title":{"type":"string"}}}', url: hook, method: 'POST', bodyTemplate: '', timeoutSeconds: 20, enabled: true }],
}), `${base}/hook`);
const hooks = () => log.filter((e) => e.url.startsWith('/hook'));
const ask = async (text) => {
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};
const waitReply = () => panel.waitForSelector('.message.assistant .reply-actions', { timeout: 20000 });

await ask('Tạo ticket');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
ok('first request offers the tool in Messages API shape', calls[0]?.tools?.[0]?.name === 'create_ticket' && calls[0].tools[0].input_schema?.type === 'object' && !calls[0].tools[0].function, JSON.stringify(calls[0]?.tools));
ok('card shows the arguments as the body', (await panel.textContent('.tool-call-request')).includes('{"title":"kiwi"}'), await panel.textContent('.tool-call-request'));
await panel.click('[data-tool-answer="allow"]');
await waitReply();
ok('reply uses the tool result', (await panel.$$eval('.message.assistant', (m) => m.at(-1).textContent)).includes('ZEBRA42'));
ok('webhook got the arguments', hooks()[0]?.json.title === 'kiwi', JSON.stringify(hooks()[0]?.json));
const second = calls[1];
const assistant = second?.messages.find((m) => m.role === 'assistant');
ok('assistant turn keeps thinking with its signature, text and tool_use', assistant?.content.map((b) => b.type).join() === 'thinking,text,tool_use' && assistant.content[0].signature === 'sig-1' && assistant.content[2].input?.title === 'kiwi', JSON.stringify(assistant?.content));
const result = second?.messages.at(-1);
ok('tool result goes back as a user tool_result block', result?.role === 'user' && result.content[0].type === 'tool_result' && result.content[0].tool_use_id === 'toolu_1' && result.content[0].content.startsWith('<tool_result name="create_ticket">'), JSON.stringify(result));
ok('reply text keeps both rounds apart', (await panel.$$eval('.message.assistant', (m) => m.at(-1).textContent)).includes('Mình gọi tool.'));

mode = 'loop';
const start = calls.length;
await ask('Gọi mãi');
for (let i = 0; i < 8; i++) {
  await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
  await panel.click('.message.tool-call .tool-call-action.is-primary');
}
await waitReply();
const last = calls.at(-1);
ok('limit ends with tools kept and tool_choice none', calls.length - start === 9 && last.tool_choice?.type === 'none' && last.tools?.length === 1, JSON.stringify({ n: calls.length - start, choice: last.tool_choice }));
ok('tool results merge into one user turn per round', last.messages.filter((m) => m.role === 'user' && m.content.every?.((b) => b.type === 'tool_result')).length === 8);

await context.close(); server.close();
