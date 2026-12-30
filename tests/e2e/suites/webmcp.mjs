import { setup, ok, ext } from '../harness.mjs';
const { context, sw, page, panel, server, port, chats } = await setup({ model: 'toolcall' });
await page.evaluate(() => {
  const tools = new Map();
  window.__calls = [];
  document.modelContext = {
    async registerTool (tool) { tools.set(tool.name, tool); },
    async getTools () { return [...tools.values()].map(({ name, description, inputSchema }) => ({ name, description, inputSchema: typeof inputSchema === 'string' ? inputSchema : JSON.stringify(inputSchema), origin: location.origin, window })); },
    async executeTool (tool, input) { window.__calls.push({ name: tool.name, input }); return tools.get(tool.name).execute(input); },
  };
  document.modelContext.registerTool({ name: 'add-todo', description: 'Add an item to the todo list', inputSchema: { type: 'object', properties: { title: { type: 'string' } } }, execute: ({ title }) => ({ content: [{ type: 'text', text: `Added ${title} ZEBRA42` }] }) });
  document.modelContext.registerTool({ name: 'broken', description: 'Has a schema that is not JSON', inputSchema: '{not json', execute: () => 'BROKEN' });
  document.modelContext.registerTool({ name: 'cart.checkout', description: 'Pay for the cart', inputSchema: { type: 'object', properties: {} }, execute: () => 'PAID' });
});
const ask = async (text) => {
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};
const lastReply = () => panel.$$eval('.message.assistant', (m) => m.at(-1)?.textContent ?? '');
const waitReply = () => panel.waitForSelector('.message.assistant .reply-actions', { timeout: 20000 });
const pageCalls = () => page.evaluate(() => window.__calls.length);

let start = chats().length;
await ask('Thêm việc');
await waitReply();
ok('page tools stay out while the setting is off', !chats()[start].json.tools);

await sw.evaluate(() => chrome.storage.local.set({ pageTools: true }));
start = chats().length;
await ask('Thêm việc kiwi');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
const offered = (chats()[start].json.tools ?? []).map((tool) => tool.function.name);
ok('page tools reach the model with safe names, and a tool with a broken schema stays out', offered.join() === 'page__add-todo,page__cart_checkout', offered.join());
const card = await panel.$eval('.message.tool-call', (c) => c.textContent);
ok('every page tool call asks first and names the page', card.includes(`127.0.0.1:${port} · add-todo`) && card.includes('kiwi'), card);
ok('nothing runs before approval', (await pageCalls()) === 0);
await panel.click('[data-tool-answer="allow"]');
await waitReply();
const calls = await page.evaluate(() => window.__calls);
ok('approved call runs in the page with the arguments', calls[0]?.name === 'add-todo' && calls[0]?.input?.title === 'kiwi "x"', JSON.stringify(calls));
ok('reply uses the page result', (await lastReply()).includes('ZEBRA42'), await lastReply());

await ask('Thêm nữa');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
await panel.click('[data-tool-answer="deny"]');
await waitReply();
ok('deny runs nothing in the page', (await pageCalls()) === 1);

await ask('Tắt tool của trang giữa chừng');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
await sw.evaluate(() => chrome.storage.local.set({ pageTools: false }));
await panel.click('[data-tool-answer="allow"]');
await waitReply();
ok('page tools turned off while the card was open do not run, and the model hears it', (await pageCalls()) === 1 && chats().at(-1).json.messages.some((m) => m.role === 'tool' && m.content.includes('did not run')), await pageCalls());
await sw.evaluate(() => chrome.storage.local.set({ pageTools: true }));

await ask('Đổi trang giữa chừng');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
await page.evaluate(() => history.pushState({}, '', '/page?moved=1'));
await page.waitForTimeout(300);
await panel.click('[data-tool-answer="allow"]');
await waitReply();
ok('a page that moved does not run the tool', (await pageCalls()) === 1 && chats().at(-1).json.messages.some((m) => m.role === 'tool' && m.content.includes('page changed')), await pageCalls());
const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html`);
await opt.waitForSelector('#pageTools');
ok('settings show the page tools switch on', await opt.$eval('#pageTools', (box) => box.checked));
await opt.uncheck('#pageTools');
await opt.click('.save');
await opt.waitForFunction(() => document.querySelector('.save').disabled);
ok('settings save the page tools switch', (await sw.evaluate(() => chrome.storage.local.get('pageTools'))).pageTools === false);
await context.close(); server.close();
