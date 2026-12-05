import { setup, ok, showAllSkills } from '../harness.mjs';

const { context, sw, panel, server, chats } = await setup();
await panel.waitForSelector('.preset');
await panel.waitForTimeout(500);
const firstOpen = await panel.evaluate(() => ({
  role: !document.getElementById('role-ask').hidden,
  tips: !document.getElementById('tool-tips').hidden,
  pill: !document.getElementById('tips-pill').hidden,
}));
ok('first open hides the role question', !firstOpen.role);
ok('first open folds the tips card into its pill', !firstOpen.tips && firstOpen.pill, JSON.stringify(firstOpen));

await panel.fill('#prompt', 'chào'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
await panel.waitForTimeout(300);
ok('first answer is remembered', Boolean((await sw.evaluate(() => chrome.storage.local.get('firstAnswerAt'))).firstAnswerAt));

await panel.click('#new-chat');
await panel.waitForSelector('#role-ask:not([hidden])', { timeout: 5000 });
ok('a new chat after the first answer asks the role', true);
ok('tips card opens after the first answer', await panel.$eval('#tool-tips', (element) => !element.hidden));
ok('five role chips', await panel.$$eval('#role-ask [data-role]', (chips) => chips.length) === 5);
const look = (selector) => panel.$eval(selector, (element) => { const style = getComputedStyle(element); return [element.getBoundingClientRect().height, style.paddingInline, style.borderRadius, style.fontSize].join(); });
const role = await look('#role-ask [data-role]');
const tip = await look('.tool-tips .tips-need');
ok('role chips match tips chips in size and shape', role === tip, `${role} vs ${tip}`);

ok('Done waits for a pick', await panel.$eval('#role-ask .role-save', (b) => b.disabled));
await panel.click('#role-ask [data-role="designer"]');
await panel.click('#role-ask [data-role="analyst"]');
ok('picked roles show pressed', (await panel.$$eval('#role-ask [aria-pressed="true"]', (c) => c.map((x) => x.dataset.role))).join() === 'analyst,designer');
await panel.click('#role-ask .role-save');
await panel.waitForSelector('#role-ask', { state: 'hidden' });
ok('picks saved and question hides', (await sw.evaluate(() => chrome.storage.local.get('role'))).role.join() === 'analyst,designer');
await showAllSkills(panel);
ok('the picked roles lead the list and other fields keep only their pinned skills', (await panel.$$eval('.preset-tray-heading', (b) => b.map((x) => x.textContent))).join() === 'Phân tích,Thiết kế,Đọc hiểu,Lập trình');
await panel.press('.preset-search', 'Escape');
const before = chats().length;
await panel.fill('#prompt', 'tiếp'); await panel.press('#prompt', 'Enter');
for (let wait = 0; chats().length === before && wait < 100; wait++) await panel.waitForTimeout(100);
const system = JSON.stringify(chats().at(-1).json.messages[0]);
ok('every picked persona is sent', system.includes('The user is a designer') && system.includes('The user is a business analyst'));
await context.close(); server.close();
