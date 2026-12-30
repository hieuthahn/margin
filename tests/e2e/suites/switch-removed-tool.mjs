import { setup, ok } from '../harness.mjs';
import { driveChain, startHeldProvider } from '../mock-held-provider.mjs';
import { startMcpServer } from '../mock-mcp-server.mjs';

const env = await setup();
const { panel, sw } = env;
const provider = await startHeldProvider();
const hooks = await startHeldProvider();
const mcp = await startMcpServer('notes');
const { idle, passTime, send, useChain, wait } = await driveChain(env, provider);
const set = (values) => sw.evaluate((next) => chrome.storage.local.set(next), values);
const hook = { id: 'h', name: 'send_note', description: 'Send a note.', inputSchema: '', url: `${hooks.url}/note`, method: 'GET', bodyTemplate: '', timeoutSeconds: 5, enabled: true };

/**
 * Leave the silent provider a with the button after a change, and let provider b call one tool.
 * @param {string} name
 * @param {() => Promise<void>} change
 * @returns {Promise<{ result: string, requests: number, ran: number, asked: string, text: string }>}
 */
async function switchAndCall (name, change) {
  await useChain(['a', 'b'], { webhookTools: [hook], mcpServers: [mcp.stored], mcpApproved: { [mcp.stored.id]: mcp.approval() } });
  Object.assign(provider.plan, { a: 'hold', b: 'hold' });
  await send('a question about the page');
  await provider.held('a');
  await wait(61_000);
  await passTime(61_000);
  await panel.waitForSelector('.wait-switch', { timeout: 6000 });
  await change();
  const before = { requests: hooks.requests.length + mcp.state.received, ran: hooks.requests.filter((line) => line.startsWith('GET')).length + mcp.state.ran.length };
  await panel.click('.wait-switch');
  const first = await provider.held('b');
  first.write({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name, arguments: '{}' } }] });
  first.end();
  if (name === hook.name) {
    await panel.click('[data-tool-answer="allow"]', { timeout: 10000 });
  }
  const second = await provider.held('b');
  second.write({ content: 'Answer after the tool.' });
  second.end();
  await idle();

  return {
    result: second.json.messages.find((message) => message.role === 'tool').content,
    requests: hooks.requests.length + mcp.state.received - before.requests,
    ran: hooks.requests.filter((line) => line.startsWith('GET')).length + mcp.state.ran.length - before.ran,
    asked: provider.asked.join('>'),
    text: await panel.textContent('#thread'),
  };
}

const tools = { webhook: ['send_note', { webhookTools: [], mcpServers: [] }], 'MCP server': ['notes__look', { webhookTools: [], mcpServers: [] }] };
for (const [label, [name, removed]] of Object.entries(tools)) {
  const gone = await switchAndCall(name, () => set(removed));
  ok(`a ${label} removed before the switch gets no request of any kind`, gone.requests === 0, JSON.stringify(gone));
  ok(`the next provider hears that the ${label} did not run, and answers`, /did not run|no tool named/.test(gone.result) && gone.asked === 'a>b>b' && gone.text.includes('Answer after the tool.'), JSON.stringify(gone));

  const kept = await switchAndCall(name, () => set({ theme: 'dark' }));
  ok(`a ${label} that stays runs exactly once after the switch`, kept.ran === 1 && !/did not run|no tool named/.test(kept.result) && kept.asked === 'a>b>b' && kept.text.includes('Answer after the tool.'), JSON.stringify(kept));
}

await env.context.close();
env.server.close();
provider.close();
hooks.close();
await mcp.stop();
