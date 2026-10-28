import { setup, ok, log } from '../harness.mjs';
const { context, sw, page, panel, server, port, chats } = await setup({ model: 'toolcall' });
const base = `http://127.0.0.1:${port}`;
const hooks = () => log.filter((e) => e.url.startsWith('/hook') || e.url.startsWith('/slowhook'));
const useModel = (model) => sw.evaluate((m) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: m })) })), model);
const useHook = (patch = {}) => sw.evaluate((tool) => chrome.storage.local.set({ webhookTools: [tool], webhookHeaders: { h1: 'Authorization: Bearer hook-secret' } }), {
  id: 'h1', name: 'create_ticket', description: 'Create a ticket in the tracker.', inputSchema: '{"type":"object","properties":{"title":{"type":"string"}},"required":["title"]}',
  url: `${base}/hook?t={{title}}`, method: 'POST', bodyTemplate: '{"text": "{{title}}"}', timeoutSeconds: 20, enabled: true, ...patch,
});
const ask = async (text) => {
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};
const lastReply = () => panel.$$eval('.message.assistant', (m) => m.at(-1)?.textContent ?? '');
const waitReply = () => panel.waitForSelector('.message.assistant .reply-actions', { timeout: 20000 });

await useHook();
await ask('Tạo ticket kiwi');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
const card = await panel.$eval('.message.tool-call', (c) => ({ head: c.querySelector('.tool-call-head').textContent, request: c.querySelector('.tool-call-request').textContent }));
ok('card names the tool', card.head.includes('create_ticket'), card.head);
ok('card shows the filled URL', card.request.startsWith(`POST ${base}/hook?t=kiwi%20%22x%22`), card.request);
ok('card shows the filled body with escaped quotes', card.request.includes('{"text": "kiwi \\"x\\""}'), card.request);
ok('card hides header values', card.request.includes('Authorization: ••••') && !card.request.includes('hook-secret'), card.request);
const buttons = await panel.$$eval('.tool-call-action', (bs) => bs.map((b) => ({ base: b.classList.contains('tool-call-action'), size: `${Math.round(b.getBoundingClientRect().height)}` })));
ok('allow and deny share class and height', buttons.length === 2 && buttons.every((b) => b.base) && new Set(buttons.map((b) => b.size)).size === 1, JSON.stringify(buttons));
ok('nothing sent before approval', hooks().length === 0);
ok('card leaves focus off Allow', await panel.evaluate(() => !document.activeElement?.matches('[data-tool-answer="allow"]')));
await page.waitForTimeout(600);
await page.screenshot({ path: 'toolcard.png' });
await panel.click('[data-tool-answer="allow"]');
await waitReply();
ok('reply uses the tool result', (await lastReply()).includes('ZEBRA42'), await lastReply());
const hook = hooks()[0];
ok('webhook got the header and body', hook?.auth === 'Bearer hook-secret' && hook?.json.text === 'kiwi "x"', JSON.stringify(hook));
const [first, second] = chats().slice(-2);
ok('first request offers the tool', first.json.tools?.[0]?.function?.name === 'create_ticket');
ok('system prompt marks tool results as data', first.json.messages[0].content.includes('<tool_result>'));
const toolMessage = second.json.messages.find((m) => m.role === 'tool');
ok('second request carries the wrapped result', toolMessage?.content.startsWith('<tool_result name="create_ticket">') && second.json.messages.some((m) => m.tool_calls?.[0]?.function?.name === 'create_ticket'), JSON.stringify(toolMessage));
ok('card settles as allowed', (await panel.$eval('.message.tool-call', (c) => c.className)).includes('is-allowed'));

await ask('Tạo ticket nữa');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
await panel.click('[data-tool-answer="deny"]');
await waitReply();
ok('deny sends nothing', hooks().length === 1, hooks().length);
ok('model hears the decline', (await lastReply()).includes('declined'), await lastReply());

await useHook({ url: `${base}/slowhook`, timeoutSeconds: 1 });
await ask('Gọi chậm');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
await panel.click('[data-tool-answer="allow"]');
await waitReply();
ok('slow webhook times out', (await lastReply()).includes('timed out after 1 seconds'), await lastReply());

await useHook();
const before = hooks().length;
await ask('Dừng giữa chừng');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
await panel.click('#send');
await panel.waitForTimeout(600);
ok('stop closes the card as denied', (await panel.$$eval('.message.tool-call', (c) => c.at(-1).className)).includes('is-denied'));
ok('stop sends nothing', hooks().length === before);
ok('stop shows the stopped note', (await panel.$$eval('.message', (m) => m.at(-1).textContent)).includes('Đã dừng'));

await useModel('toolfail');
await sw.evaluate(() => chrome.storage.local.get(['providers', 'providerChain', 'providerKeys']).then(({ providers, providerChain, providerKeys }) => chrome.storage.local.set({
  providers: [...providers, { ...providers[0], id: 'ds2', label: 'Backup' }],
  providerChain: [providerChain[0], { id: 'ds2', enabled: true }, ...providerChain.slice(1)],
  providerKeys: { ...providerKeys, ds2: 'k' },
})));
const failStart = hooks().length;
await ask('Gọi rồi hỏng');
await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
await panel.click('[data-tool-answer="allow"]');
await panel.waitForSelector('.message.error', { timeout: 15000 });
await panel.waitForTimeout(500);
ok('failure after a sent call does not replay the turn', hooks().length - failStart === 1 && (await panel.$$eval('.message.tool-call', (c) => c.length)) === 1, hooks().length - failStart);
ok('no fallback note after a sent call', !(await panel.$$eval('.message.meta', (m) => m.map((x) => x.textContent).join(' '))).includes('Backup'));
await sw.evaluate(() => chrome.storage.local.get(['providers', 'providerChain']).then(({ providers, providerChain }) => chrome.storage.local.set({
  providers: providers.filter((p) => p.id !== 'ds2'),
  providerChain: providerChain.filter((step) => step.id !== 'ds2'),
})));

await useModel('toolloop');
const loopStart = hooks().length;
const chatStart = chats().length;
await ask('Gọi mãi');
for (let i = 0; i < 8; i++) {
  await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
  await panel.click('.message.tool-call .tool-call-action.is-primary');
}
await waitReply();
ok('loop stops after 8 rounds', hooks().length - loopStart === 8, hooks().length - loopStart);
ok('last request goes out without tools', chats().length - chatStart === 9 && !chats().at(-1).json.tools, chats().length - chatStart);
ok('limit note shown', (await panel.$$eval('.message.meta', (m) => m.map((x) => x.textContent).join(' '))).includes('8 vòng'));

await useModel('toolcall');
await useHook({ url: `${base}/hook500?t={{title}}` });
await ask('Tạo ticket hỏng');
await panel.waitForSelector('[data-tool-answer="allow"]', { timeout: 10000 });
await panel.click('[data-tool-answer="allow"]');
await waitReply();
const failedSteps = await panel.$$eval('.message.assistant:last-of-type .thinking-step', (items) => items.map((item) => ({ text: item.textContent, failed: item.hasAttribute('data-failed') })));
ok('a webhook that answers 500 is marked failed in the trail', failedSteps.length === 1 && failedSteps[0].failed && failedSteps[0].text === 'Gọi create_ticket bị lỗi', JSON.stringify(failedSteps));

await context.close(); server.close();
