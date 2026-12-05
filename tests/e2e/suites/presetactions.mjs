import { setup, ok } from '../harness.mjs';
const errors = [];
const { context, page, panel, server, chats, lastUser } = await setup();
page.on('pageerror', (e) => errors.push(e.message));
const sentPast = async (count) => {
  for (let waited = 0; waited < 20000 && chats().length <= count; waited += 100) {
    await panel.waitForTimeout(100);
  }
};
const done = () => panel.waitForFunction(() => !document.body.classList.contains('busy') && document.querySelector('.message.assistant .reply-actions'), null, { timeout: 20000 });
await panel.click('.preset:has-text("Tóm tắt")');
await done();
const sourceLine = await panel.$$eval('.message.meta', (metas) => metas.map((meta) => meta.textContent));
ok('the page line names the page without the extractor', sourceLine.length === 1 && !/readability|nguồn|source/i.test(sourceLine[0]), JSON.stringify(sourceLine));
const user = panel.locator('.message.user').first();
await user.hover(); await panel.waitForTimeout(250);
ok('preset message shows resend and edit', await user.locator('.user-retry').isVisible() && await user.locator('.user-edit').isVisible());

const before = chats().length;
await user.locator('.user-retry').click();
await sentPast(before);
await done();
ok('resend runs the preset again on the page', chats().length === before + 1 && lastUser().includes('page_content') && lastUser().includes('Main takeaway'));
ok('resend keeps one question and one reply', (await panel.locator('.message.user').count()) === 1 && (await panel.locator('.message.assistant').count()) === 1);

const again = panel.locator('.message.user').first();
await again.hover(); await again.locator('.user-edit').click();
const editor = panel.locator('.message.user.editing .inline-input');
await editor.waitFor();
ok('edit opens the slash command of the preset', (await editor.textContent()) === '/summary', await editor.textContent());
await editor.fill('/summary chỉ 3 ý');
const sent = chats().length;
await editor.press('Enter');
await sentPast(sent);
await done();
ok('edited preset runs with the note', chats().length === sent + 1 && lastUser().includes('Extra request from the user: chỉ 3 ý'));
ok('edited preset replaces the old question', (await panel.locator('.message.user').count()) === 1 && (await panel.locator('.message.user').first().evaluate((m) => m.firstChild?.textContent)).includes('chỉ 3 ý'));
ok('no page errors', errors.length === 0, errors.join(' | '));
await context.close(); server.close();
