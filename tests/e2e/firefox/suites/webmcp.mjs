import { log, ok, setup } from '../harness.mjs';

const chats = () => log.filter((entry) => entry.url.endsWith('/chat/completions'));
const h = await setup({ storage: { pageTools: true } });
try {
  await h.bootFrame.evaluate(async () => {
    const { providers } = await browser.storage.local.get('providers');
    await browser.storage.local.set({ providers: providers.map((provider) => ({ ...provider, defaultModel: 'toolcall' })) });
  });
  await h.page.evaluate(() => {
    const tools = new Map();
    window.calls = [];
    document.modelContext = {
      async registerTool (tool) {
        tools.set(tool.name, tool);
      },
      async getTools () {
        return [...tools.values()].map(({ name, description, inputSchema }) => ({ name, description, inputSchema: typeof inputSchema === 'string' ? inputSchema : JSON.stringify(inputSchema) }));
      },
      async executeTool (tool, input) {
        window.calls.push({ name: tool.name, input });

        return tools.get(tool.name).execute(input);
      },
    };
    document.modelContext.registerTool({ name: 'add-todo', description: 'Add an item to the todo list', inputSchema: { type: 'object', properties: { title: { type: 'string' } } }, execute: ({ title }) => ({ content: [{ type: 'text', text: `Added ${title} ZEBRA42` }] }) });
    document.modelContext.registerTool({ name: 'broken', description: 'Has a schema that is not JSON', inputSchema: '{not json', execute: () => 'BROKEN' });
  });
  const panel = await h.openOverlay();
  const start = chats().length;
  await panel.click('#prompt');
  await panel.type('Thêm việc kiwi');
  await panel.press('Enter');
  await panel.waitFor(() => Boolean(document.querySelector('.message.tool-call .tool-call-action')), [], 20000);
  const offered = (chats()[start]?.json.tools ?? []).map((tool) => tool.function.name);
  ok('the page\'s WebMCP tools reach the model through the relay, minus the broken one', offered.join() === 'page__add-todo', offered.join());
  ok('nothing runs in the page before approval', (await h.page.evaluate(() => window.calls.length)) === 0);
  await panel.click('[data-tool-answer="allow"]');
  await panel.waitFor(() => Boolean(document.querySelector('.message.assistant .reply-actions')), [], 20000);
  const calls = await h.page.evaluate(() => window.calls);
  ok('the approved call runs in the page world with its arguments', calls[0]?.name === 'add-todo' && String(calls[0]?.input?.title).includes('kiwi'), JSON.stringify(calls));
  const reply = await panel.evaluate(() => [...document.querySelectorAll('.message.assistant')].at(-1)?.textContent ?? '');
  ok('the reply uses the page tool\'s result', reply.includes('ZEBRA42'), reply.slice(0, 160));
} finally {
  await h.close();
}
