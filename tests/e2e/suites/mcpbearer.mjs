import { setup, ok, ext } from '../harness.mjs';
const url = 'http://margin-public.invalid/mcp';
const { context, server } = await setup({ storage: {
  barExpanded: true,
  mcpServers: [{ id: 'm1', name: 'tracker', url, readTools: ['search'], actionTools: [], blockedTools: [], enabled: true }],
  mcpAuth: { m1: { url, tokens: { access_token: 'tok-public', token_type: 'Bearer' } } },
} });
const sent = [];
await context.route('http://margin-public.invalid/**', async (route) => {
  sent.push({ url: route.request().url(), auth: route.request().headers().authorization ?? '' });
  await route.fulfill({ status: 500, body: 'no' });
});
const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#tools`);
await opt.waitForSelector('#mcp-list .mcp');
await opt.evaluate(() => {
  chrome.permissions.request = async () => true;
});
await opt.locator('#mcp-list .mcp [data-mcp-action=inspect]').click();
await opt.waitForFunction(() => /Server có|Không kiểm tra/.test(document.querySelector('.mcp-review .hint')?.textContent ?? ''), null, { timeout: 20000 });
const hint = await opt.textContent('.mcp-review .hint');
ok('Check refuses a stored sign-in token over http to a public host', hint.includes('Margin không gửi header tới margin-public.invalid'), hint);
ok('no request carried the token to the public http host', sent.every((entry) => entry.auth === ''), JSON.stringify(sent));
await context.close(); server.close();
