import { setup, ok, ext } from '../harness.mjs';
import { distDir } from '../paths.mjs';

const { context, sw, panel, server } = await setup({
  extPath: distDir,
  storage: { barExpanded: true, role: 'developer', providerChain: [{ id: 'ds', enabled: false }, { id: 'chatgpt', enabled: true }, { id: 'claude', enabled: true }] },
});
const manifest = await sw.evaluate(() => chrome.runtime.getManifest());
const granted = await sw.evaluate(() => chrome.permissions.getAll());
ok('native messaging is optional and not granted at install', !manifest.permissions.includes('nativeMessaging') && manifest.optional_permissions.includes('nativeMessaging') && !granted.permissions.includes('nativeMessaging'));
await panel.waitForSelector('#onboard:not([hidden])', { timeout: 5000 });
ok('panel starts and offers setup without the grant', true);
await panel.click('.onboard-advanced summary');
ok('CLI door offers the native grant', (await panel.$$eval('.onboard-advanced .onboard-secondary', (bs) => bs.map((b) => b.textContent))).includes('Cho phép kết nối Codex và Claude'));

ok('setup without an AI keeps the composer inert', await panel.$eval('#composer', (composer) => composer.inert));
const chain = (ds) => sw.evaluate((enabled) => chrome.storage.local.set({ providerChain: [{ id: 'ds', enabled }, { id: 'chatgpt', enabled: true }, { id: 'claude', enabled: true }] }), ds);
await chain(true);
await panel.waitForFunction(() => document.getElementById('onboard').hidden && !document.getElementById('composer').inert);
await panel.fill('#prompt', 'xin chào'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
await chain(false);
await panel.waitForFunction(() => !document.getElementById('onboard').hidden);
await panel.evaluate(() => {
  globalThis.permissionCalls = [];
  chrome.permissions.request = async (request) => { globalThis.permissionCalls.push(request); return true; };
});
await panel.fill('#prompt', 'chào'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.error .error-fix:not([hidden])', { timeout: 10000 });
const card = await panel.$eval('.message.error', (c) => ({ text: c.querySelector('.error-text').textContent, buttons: [...c.querySelectorAll('.error-action:not([hidden])')].map((b) => b.textContent), setup: Boolean(c.querySelector('.error-setup')) }));
ok('send shows the native permission card, not host missing', card.text.includes('cần quyền kết nối') && card.buttons[0] === 'Cho phép kết nối Codex và Claude', JSON.stringify(card));
await panel.hover('#prompt');
const look = await panel.$eval('.message.error', async (c) => {
  await Promise.all(c.getAnimations({ subtree: true }).map((animation) => animation.finished));
  const probe = (value) => { const element = document.body.appendChild(document.createElement('span')); element.style.color = value; const color = getComputedStyle(element).color; element.remove(); return color; };
  return { permission: c.classList.contains('is-permission'), role: c.getAttribute('role'), color: getComputedStyle(c).color, danger: probe('var(--danger)'), fix: getComputedStyle(c.querySelector('.error-fix')).backgroundColor, accent: probe('var(--accent)') };
});
ok('a permission request reads as a request, not an error, and is still announced', look.permission && look.role === 'alert' && look.color !== look.danger && look.fix === look.accent, JSON.stringify(look));
const cardShot = async (name) => { const area = await panel.$('#thread') ?? await panel.$('.message.error'); await area.screenshot({ path: name }); };
await cardShot('native-opt-permission.png');
await (panel.page?.() ?? panel).emulateMedia({ colorScheme: 'dark' });
await panel.waitForTimeout(150);
await cardShot('native-opt-permission-dark.png');
await (panel.page?.() ?? panel).emulateMedia({ colorScheme: 'light' });
await panel.click('.message.error .error-retry');
await panel.waitForFunction(() => !document.querySelector('.message.error.is-retrying'), null, { timeout: 10000 });
await panel.waitForTimeout(400);
const again = await panel.$$eval('.message.error', (cs) => cs.map((c) => ({ count: c.querySelector('.error-count').hidden ? '' : c.querySelector('.error-count').textContent, repeat: c.classList.contains('is-repeat') })));
ok('retrying keeps one quiet card with no repeat counter', again.length === 1 && !again[0].count && !again[0].repeat, JSON.stringify(again));
ok('card keeps the free setup escape hatch', card.setup);
const sizes = await panel.$$eval('.message.error .error-action:not([hidden])', (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
ok('allow button matches sibling actions', sizes.every((h) => h === sizes[0]), JSON.stringify(sizes));
await panel.click('.message.error .error-fix');
await panel.waitForTimeout(500);
const calls = await panel.evaluate(() => globalThis.permissionCalls);
ok('allow requests nativeMessaging from the click', calls.at(-1).permissions?.join() === 'nativeMessaging', JSON.stringify(calls));
ok('identity is optional and not granted at install', manifest.optional_permissions.includes('identity') && !manifest.permissions.includes('identity') && !granted.permissions.includes('identity'));
const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#tools`);
await opt.waitForSelector('#mcp');
await opt.evaluate(() => {
  globalThis.permissionCalls = [];
  chrome.permissions.request = async (request) => { globalThis.permissionCalls.push(request); return true; };
});
await opt.click('#add-mcp');
await opt.locator('#mcp-list [data-mcp-field=name]').fill('remote');
await opt.locator('#mcp-list [data-mcp-field=url]').fill('https://mcp.example.invalid/mcp');
await opt.click('#mcp-list [data-mcp-action=inspect]');
await opt.waitForFunction(() => globalThis.permissionCalls.length > 0);
const mcpAsk = await opt.evaluate(() => globalThis.permissionCalls[0]);
ok('MCP check asks for identity with the origin when it is optional', mcpAsk.permissions?.includes('identity') && mcpAsk.origins?.includes('https://mcp.example.invalid/*'), JSON.stringify(mcpAsk));
await context.close(); server.close();
