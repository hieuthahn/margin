import { setup, ok, ext } from '../harness.mjs';
const { context, sw, page, panel, server, chats } = await setup({ model: 'slow' });
await panel.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
const users = () => panel.$$eval('.message.user', (m) => m.length);
const done = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });

await panel.fill('#prompt', 'Câu một'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .stream-fade', { timeout: 10000 });
ok('new words fade in while streaming', true);
await panel.locator('.message.user').hover(); await panel.waitForTimeout(250);
ok('stop shows on the pending message on hover', await panel.locator('.message.user.is-pending .user-stop').isVisible());
await panel.click('.message.user .user-stop');
await done();
ok('stop ends the reply', await panel.$$eval('.message.meta, .message.assistant', (m) => m.some((x) => /dừng|t\d/i.test(x.textContent))));
ok('stop hides after reply ends', !(await panel.locator('.message.user .user-stop').isVisible()));

await panel.fill('#prompt', 'Câu hai'); await panel.press('#prompt', 'Enter');
await done();
const reply = await panel.$eval('.message.assistant:last-of-type', (m) => m.querySelector('div > div')?.textContent ?? m.textContent);
ok('smooth reveal still shows the full reply', reply.includes('t0') && reply.includes('t49'), reply.slice(0, 40) + '…' + reply.slice(-30));
ok('no fade spans left after finish', (await panel.$$('.stream-fade')).length === 0);

const second = panel.locator('.message.user').nth(1);
await second.hover();
ok('hover shows resend, edit, copy', await second.locator('.user-retry').isVisible() && await second.locator('.user-edit').isVisible() && await second.locator('.user-copy').isVisible());
await second.locator('.user-copy').click();
ok('copy writes the message text', (await panel.evaluate(() => window.copied)) === 'Câu hai');

const before = chats().length;
await second.hover(); await second.locator('.user-retry').click();
await panel.waitForTimeout(300);
await done();
ok('resend sends the same text again', chats().length === before + 1 && JSON.stringify(chats().at(-1).json.messages.at(-1).content).includes('Câu hai'));
ok('resend keeps one copy of the message', (await panel.$$eval('.message.user', (m) => m.filter((x) => x.firstChild?.textContent === 'Câu hai').length)) === 1, await users());

const last = panel.locator('.message.user').last();
await last.hover(); await last.locator('.user-edit').click();
await panel.waitForTimeout(300);
const editor = panel.locator('.message.user.editing .inline-input');
ok('edit opens an editor in the message itself', await editor.isVisible() && (await editor.textContent()) === 'Câu hai' && (await panel.textContent('#prompt')) === '');
ok('editor takes focus and keeps the reply visible', await panel.evaluate(() => document.activeElement?.classList.contains('inline-input')) && (await users()) === 2 && (await panel.locator('.message.assistant').count()) === 2);
await page.screenshot({ path: 'useractions.png', clip: { x: 480, y: 0, width: 420, height: 900 } });
await editor.press('Escape');
ok('Escape restores the message as it was', !(await panel.locator('.message.user.editing').count()) && (await last.evaluate((m) => m.firstChild?.textContent)) === 'Câu hai' && await last.locator('.user-actions').count() === 1);
await last.hover(); await last.locator('.user-edit').click();
await editor.waitFor();
await editor.click(); await page.keyboard.press('Meta+A'); await page.keyboard.press('Backspace');
ok('empty edit cannot be sent', await panel.locator('.inline-send').isDisabled());
await editor.fill('Câu hai đã sửa');
const sentBefore = chats().length;
await editor.press('Enter');
await panel.waitForTimeout(300);
await done();
ok('Enter sends the edit in place', chats().length === sentBefore + 1 && JSON.stringify(chats().at(-1).json.messages.at(-1).content).includes('Câu hai đã sửa'));
ok('edited message replaces the old one and its reply', (await users()) === 2 && (await panel.locator('.message.user').last().evaluate((m) => m.firstChild?.textContent)) === 'Câu hai đã sửa' && (await panel.locator('.message.assistant').count()) === 2);
await context.close(); server.close();
