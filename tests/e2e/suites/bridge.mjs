import { setup, ok } from '../harness.mjs';
import { nativeHostProfile } from '../native-profile.mjs';
import { fixturesDir } from '../paths.mjs';
const { context, sw, page, panel, server, chats } = await setup({ model: 'toolcall', userDataDir: await nativeHostProfile() });
const useTool = (patch) => sw.evaluate((tool) => chrome.storage.local.set({ browserTools: [tool] }), {
  id: 'bridge', name: 'bridge', label: 'Bridge', command: process.execPath, args: [`${fixturesDir}/bridge-mcp.mjs`],
  readTools: ['echo'], actionTools: [], blockedTools: ['wipe'], instructions: 'BRIDGE-NOTES: call echo first.', enabled: true, ...patch,
});
const ask = async (text) => {
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};
const lastReply = () => panel.$$eval('.message.assistant', (m) => m.at(-1)?.textContent ?? '');
const waitReply = () => panel.waitForSelector('.message.assistant .reply-actions', { timeout: 40000 });
const metaText = () => panel.$$eval('.message.meta', (m) => m.map((x) => x.textContent).join(' '));
await page.bringToFront();

await useTool();
let start = chats().length;
await ask('Echo kiwi');
await waitReply();
const first = chats()[start].json;
ok('API turn offers the bridged read tool only', (first.tools ?? []).map((tool) => tool.function.name).join() === 'bridge__echo', JSON.stringify(first.tools?.map((tool) => tool.function.name)));
ok('tool instructions join the system prompt', first.messages[0].content.includes('BRIDGE-NOTES'));
ok('read tool runs without a card', (await panel.$$eval('.message.tool-call', (c) => c.length)) === 0);
ok('reply uses the bridged result', (await lastReply()).includes('ZEBRA42'), await lastReply());

await sw.evaluate(() => chrome.storage.local.set({ allowActions: true }));
await useTool({ readTools: [], actionTools: ['wipe'], blockedTools: [] });
start = chats().length;
await ask('Xoá hết');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 40000 });
ok('listed actions scope out unlisted tools, as on the CLI path', (chats()[start].json.tools ?? []).map((tool) => tool.function.name).join() === 'bridge__wipe', JSON.stringify(chats()[start].json.tools?.map((tool) => tool.function.name)));
ok('action card names the tool', (await panel.$eval('.message.tool-call', (c) => c.textContent)).includes('bridge · wipe'));
await panel.click('[data-tool-answer="allow"]');
await waitReply();
ok('approved action runs through the bridge', (await lastReply()).includes('WIPED'), await lastReply());

await useTool({ readTools: ['big'], blockedTools: [] });
await ask('Lấy dữ liệu lớn');
await waitReply();
const toolMessage = chats().at(-1).json.messages.find((m) => m.role === 'tool');
ok('oversized result crosses the native port and reaches the model cut', (await lastReply()).includes('BIGSTART') && toolMessage?.content.includes('[cut at 8000 characters]'), toolMessage?.content.length);

await useTool({ command: '/nonexistent/bin/bridge' });
start = chats().length;
await ask('Không có lệnh');
await waitReply();
ok('missing command shows a note', (await metaText()).includes('MCP server bridge') && (await metaText()).includes('not installed'), await metaText());
ok('turn answers without the tool', !chats()[start].json.tools);

await context.close(); server.close();
