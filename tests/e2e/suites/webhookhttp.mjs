import { setup, ok, ext } from '../harness.mjs';
const { context, sw, panel, server, chats } = await setup({ model: 'toolcall' });
const sent = [];
const capture = async (route) => {
  sent.push({ url: route.request().url(), body: route.request().postData() ?? '' });
  await route.fulfill({ status: 200, body: 'ok' });
};
await context.route('http://margin-public.invalid/**', capture);
await context.route('http://10.255.255.1/**', capture);

const callHook = async (url) => {
  await sw.evaluate((hookUrl) => chrome.storage.local.set({
    webhookTools: [{ id: 'h1', name: 'create_ticket', description: 'Create a ticket.', inputSchema: '{"type":"object","properties":{"title":{"type":"string"}}}', url: hookUrl, method: 'POST', bodyTemplate: '', timeoutSeconds: 20, enabled: true }],
    webhookHeaders: {},
  }), url);
  await panel.click('#new-chat');
  await panel.fill('#prompt', 'Tạo ticket');
  await panel.press('#prompt', 'Enter');
  await panel.waitForSelector('.message.tool-call .tool-call-action', { timeout: 10000 });
  await panel.click('[data-tool-answer="allow"]');
  await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 20000 });

  return chats().at(-1)?.json.messages.find((message) => message.role === 'tool')?.content ?? '';
};

const publicResult = await callHook('http://margin-public.invalid/hook?t={{title}}');
ok('a webhook with no headers refuses plain http to a public host', publicResult.includes('margin-public.invalid') && !publicResult.includes('HTTP 200'), publicResult);
ok('no page data reached the public http host', sent.length === 0, JSON.stringify(sent));

const lanResult = await callHook('http://10.255.255.1/hook');
ok('a webhook refuses plain http to a LAN host', lanResult.includes('10.255.255.1') && !lanResult.includes('HTTP 200'), lanResult);
ok('no page data reached the LAN http host', sent.length === 0, JSON.stringify(sent));

const opt = await context.newPage();
opt.on('dialog', (dialog) => dialog.accept());
await opt.goto(`chrome-extension://${ext}/options.html#tools`);
await opt.waitForSelector('#webhooks');
await opt.evaluate(() => {
  chrome.permissions.request = async () => true;
});
const row = opt.locator('#webhook-list .webhook').last();
if (!await row.locator('[data-webhook-field=url]').isVisible()) {
  await row.locator('[data-webhook-action=edit]').click();
}
await row.locator('[data-webhook-field=url]').fill('http://margin-public.invalid/hook');
await opt.click('.save');
await opt.waitForTimeout(300);
const status = await opt.textContent('#status');
const stored = (await sw.evaluate(() => chrome.storage.local.get('webhookTools'))).webhookTools;
ok('Save refuses a webhook URL over plain http to a public host', status.includes('https://') && stored[0].url !== 'http://margin-public.invalid/hook', JSON.stringify({ status, url: stored[0].url }));
await row.locator('[data-webhook-field=url]').fill(`http://127.0.0.1:${server.address().port}/hook`);
await opt.click('.save');
await opt.waitForTimeout(300);
const loopbackUrl = (await sw.evaluate(() => chrome.storage.local.get('webhookTools'))).webhookTools[0].url;
ok('Save still takes a webhook on this computer over http', loopbackUrl.startsWith('http://127.0.0.1:'), JSON.stringify({ status: await opt.textContent('#status'), loopbackUrl }));
await context.close(); server.close();
