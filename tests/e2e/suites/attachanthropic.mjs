import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port } = await setup();
const calls = [];
let wanted = 'files';
const sse = (events) => events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
const toolTurn = (url) => [
  { type: 'message_start', message: { id: 'msg_a', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 100, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_att', name: 'read_page_attachment', input: {} } },
  { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ url }) } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } },
  { type: 'message_stop' },
];
const textTurn = [
  { type: 'message_start', message: { id: 'msg_t', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 100, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Đã đọc.' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
  { type: 'message_stop' },
];
await context.route('https://api.anthropic.com/**', async (route) => {
  const body = JSON.parse(route.request().postData() ?? '{}');
  calls.push(body);
  const sent = JSON.stringify(body.messages);
  const answered = body.messages.some((message) => Array.isArray(message.content) && message.content.some((block) => block.type === 'tool_result'));
  const url = `http://127.0.0.1:${port}${sent.match(wanted === 'files' ? /\/files\/spec-[^\s"\\]+/ : /\/img\/[^\s"\\]+/)?.[0] ?? ''}`;
  const offered = body.tools?.some((tool) => tool.name === 'read_page_attachment');

  return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse(offered && !answered ? toolTurn(url) : textTurn) });
});
await sw.evaluate(() => chrome.storage.local.set({
  providers: [{ id: 'an', preset: 'anthropic', label: 'Anthropic API (Claude)', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-opus-5-5', models: ['claude-opus-5-5'] }],
  providerChain: [{ id: 'an', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { an: 'sk-ant-test' },
}));
await page.goto(`http://127.0.0.1:${port}/fullpage`);
await page.waitForTimeout(500);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');

/**
 * Ask in a fresh chat and return the requests the turn sent.
 * @param {string} text
 * @returns {Promise<Array<object>>}
 */
async function ask (text) {
  const before = calls.length;
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
  await panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }).catch(() => {});

  return calls.slice(before);
}
const resultBlock = (requests) => requests.at(-1)?.messages.at(-1)?.content?.find?.((block) => block.type === 'tool_result');

const pdf = await ask('Đọc đặc tả');
const pdfTool = pdf[0]?.tools?.find((tool) => tool.name === 'read_page_attachment');
ok('the tool is offered in Messages API shape', pdfTool?.input_schema?.properties?.url?.type === 'string' && !pdfTool.function, JSON.stringify(pdf[0]?.tools));
ok('the system prompt tells Claude about the tool', JSON.stringify(pdf[0]?.system).includes('read_page_attachment with a URL'));
const pdfResult = resultBlock(pdf);
ok('a PDF result goes back as a plain text tool_result', pdf.length === 2 && pdfResult?.tool_use_id === 'toolu_att' && typeof pdfResult.content === 'string' && pdfResult.content.includes('PDF-DELTA'), JSON.stringify(pdfResult).slice(0, 300));

wanted = 'images';
const image = await ask('Xem sơ đồ');
const imageResult = resultBlock(image);
const blocks = Array.isArray(imageResult?.content) ? imageResult.content : [];
ok('an image result goes back inside the tool_result as text then image', blocks.map((block) => block.type).join() === 'text,image' && blocks[0].text.startsWith('<tool_result name="read_page_attachment">'), JSON.stringify(blocks.map((block) => block.type)));
ok('the image block carries base64 JPEG data', blocks[1]?.source?.type === 'base64' && blocks[1].source.media_type === 'image/jpeg' && blocks[1].source.data.length > 100, JSON.stringify(blocks[1]?.source ?? {}).slice(0, 120));
ok('no stray images field leaks into the request', !JSON.stringify(image.at(-1)?.messages ?? []).includes('"images"'));
ok('the image result adds no extra user turn after the tool_result', image.at(-1)?.messages.at(-1)?.content.every((block) => block.type === 'tool_result'));

await context.close();
server.close();
