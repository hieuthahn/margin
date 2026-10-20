import { setup, ok, ext } from '../harness.mjs';
import { oauthState } from '../mock.mjs';
const { context, sw, page, panel, server, port, chats } = await setup({ model: 'toolcall' });
const base = `http://127.0.0.1:${port}`;
const auth = async () => (await sw.evaluate(() => chrome.storage.local.get('mcpAuth'))).mcpAuth ?? {};
const opt = await context.newPage();
opt.on('dialog', (d) => d.accept());
await opt.goto(`chrome-extension://${ext}/options.html#tools`);
await opt.waitForSelector('#mcp');
await opt.evaluate(() => {
  window.__requested = [];
  window.__signIns = 0;
  chrome.permissions.request = async (wanted) => {
    window.__requested.push(wanted);
    return true;
  };
  chrome.identity.launchWebAuthFlow = async ({ url }) => {
    window.__signIns++;
    await fetch(url);
    const asked = new URL(url);
    return `${asked.searchParams.get('redirect_uri')}?code=good-code&state=${asked.searchParams.get('state')}`;
  };
});

await opt.click('#add-mcp');
const row = opt.locator('#mcp-list .mcp').last();
await row.locator('[data-mcp-field=name]').fill('secure');
await row.locator('[data-mcp-field=url]').fill(`${base}/mcpauth`);
await row.locator('[data-mcp-field=readTools]').fill('search');
await row.locator('[data-mcp-action=inspect]').click();
await opt.waitForFunction(() => /Server có|Không kiểm tra/.test(document.querySelector('.mcp-review .hint')?.textContent ?? ''), null, { timeout: 20000 });
const hint = await opt.textContent('.mcp-review .hint');
ok('check signs in through OAuth and lists tools', hint.startsWith('Đã đăng nhập') && (await opt.$$eval('.mcp-tool', (r) => r.length)) === 3, hint);
ok('one sign-in window, one registration, PKCE verified', (await opt.evaluate(() => window.__signIns)) === 1 && oauthState.registered === 1 && oauthState.issued === 1, JSON.stringify(oauthState));
const identityOptional = await opt.evaluate(() => Boolean(chrome.runtime.getManifest().optional_permissions?.includes('identity')));
const identityAsked = (await opt.evaluate(() => window.__requested)).some((r) => r.permissions?.includes('identity'));
ok('check asks for identity exactly when the manifest keeps it optional', identityAsked === identityOptional, JSON.stringify({ identityOptional, identityAsked }));
const stored = Object.values(await auth())[0];
ok('tokens kept apart from the server list', stored?.tokens?.access_token === 'at-1' && stored.url === `${base}/mcpauth` && !JSON.stringify((await sw.evaluate(() => chrome.storage.local.get('mcpServers'))).mcpServers ?? []).includes('at-1'), JSON.stringify(stored?.tokens));
const actionHeights = await opt.$$eval('.mcp-actions button', (bs) => bs.map((b) => `${b.className}|${Math.round(b.getBoundingClientRect().height)}`));
ok('approve and sign out share class and height', actionHeights.length === 2 && new Set(actionHeights).size === 1, JSON.stringify(actionHeights));
await opt.click('.mcp-review [data-mcp-action=approve]');
await opt.click('.save');
await opt.waitForFunction(() => document.querySelector('.save').disabled);
await row.locator('[data-mcp-action=inspect]').click();
await opt.waitForFunction(() => document.querySelector('.mcp-review .hint')?.textContent.startsWith('Đã đăng nhập'), null, { timeout: 20000 });
ok('a second check reuses the tokens', (await opt.evaluate(() => window.__signIns)) === 1 && oauthState.issued === 1);

const ask = async (text) => {
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};
const lastReply = () => panel.$$eval('.message.assistant', (m) => m.at(-1)?.textContent ?? '');
const waitReply = () => panel.waitForSelector('.message.assistant .reply-actions', { timeout: 20000 });
const metaText = () => panel.$$eval('.message.meta', (m) => m.map((x) => x.textContent).join(' '));
await page.bringToFront();
await ask('Tìm có đăng nhập');
await waitReply();
ok('chat turn uses the OAuth token', (await lastReply()).includes('MCP42 search'), await lastReply());

oauthState.access = 'rotated-on-server';
await ask('Token hết hạn');
await waitReply();
ok('expired token refreshes without a window', oauthState.refreshed === 1 && (await lastReply()).includes('MCP42 search'), `${oauthState.refreshed} ${await lastReply()}`);

oauthState.refresh = 'rt-revoked';
oauthState.access = 'rotated-again';
let start = chats().length;
await ask('Refresh bị thu hồi');
await waitReply();
ok('revoked refresh asks to sign in again in Settings', (await metaText()).includes('MCP server secure cần đăng nhập lại'), await metaText());
ok('turn runs without the server', !chats()[start].json.tools);

await opt.bringToFront();
await row.locator('[data-mcp-action=signout]').click().catch(() => {});
oauthState.refresh = 'rt-1';
oauthState.access = 'at-1';
await row.locator('[data-mcp-action=inspect]').click();
await opt.waitForFunction(() => document.querySelector('.mcp-review .hint')?.textContent.startsWith('Đã đăng nhập'), null, { timeout: 20000 });
await row.locator('[data-mcp-action=signout]').click();
await opt.waitForFunction(() => document.querySelector('.mcp-review .hint')?.textContent.startsWith('Đã đăng xuất'));
ok('sign out forgets the tokens', Object.keys(await auth()).length === 0, JSON.stringify(await auth()));
await context.close(); server.close();
