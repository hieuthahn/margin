import { setup, ok } from '../harness.mjs';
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
ok('CLI door offers the native grant', (await panel.$$eval('.onboard-advanced .onboard-primary', (bs) => bs.map((b) => b.textContent))).includes('Cho phép kết nối Codex và Claude'));

await panel.evaluate(() => {
  globalThis.permissionCalls = [];
  chrome.permissions.request = async (request) => { globalThis.permissionCalls.push(request); return true; };
});
await panel.fill('#prompt', 'chào'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.error .error-fix:not([hidden])', { timeout: 10000 });
const card = await panel.$eval('.message.error', (c) => ({ text: c.querySelector('.error-text').textContent, buttons: [...c.querySelectorAll('.error-action:not([hidden])')].map((b) => b.textContent), setup: Boolean(c.querySelector('.error-setup')) }));
ok('send shows the native permission card, not host missing', card.text.includes('chưa được phép kết nối') && card.buttons[0] === 'Cho phép kết nối Codex và Claude', JSON.stringify(card));
ok('card keeps the free setup escape hatch', card.setup);
const sizes = await panel.$$eval('.message.error .error-action:not([hidden])', (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
ok('allow button matches sibling actions', sizes.every((h) => h === sizes[0]), JSON.stringify(sizes));
await panel.click('.message.error .error-fix');
await panel.waitForTimeout(500);
const calls = await panel.evaluate(() => globalThis.permissionCalls);
ok('allow requests nativeMessaging from the click', calls.at(-1).permissions?.join() === 'nativeMessaging', JSON.stringify(calls));
await context.close(); server.close();
