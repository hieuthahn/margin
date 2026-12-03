import { setup, ok } from '../harness.mjs';
const { context, page, panel, server, chats } = await setup({ model: 'tasks' });
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.click('#prompt');
const sent0 = chats().length;
for (const [typed, lang] of [['```', null], ['```ts', 'ts'], ['~~~', null]]) {
  await page.keyboard.type(typed); await page.keyboard.press('Enter'); await page.keyboard.type('x = 1');
  const r = await panel.$eval('#prompt', (e) => ({ code: e.querySelector('pre code')?.textContent, cls: e.querySelector('pre code')?.className ?? '', text: e.textContent }));
  ok(`${typed} then Enter opens a code block`, r.code === 'x = 1' && (lang ? r.cls.includes(`language-${lang}`) : true) && chats().length === sent0, JSON.stringify(r));
  await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Backspace');
}
await page.keyboard.type('xin chào'); await page.keyboard.press('Enter');
await panel.waitForSelector('.reply-share');
const box = (sel) => panel.$eval(sel, (b) => { const r = b.getBoundingClientRect(); const s = b.querySelector('svg').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(s.width), Math.round(s.height), Math.round(r.top)]; });
const [c, sh] = [await box('.reply-copy'), await box('.reply-share')];
ok('share and copy match in size, icon size and row', JSON.stringify(c) === JSON.stringify(sh), `${c} vs ${sh}`);
await panel.click('#prompt'); await page.keyboard.type('Gõ `inline` thử ');
for (const scheme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: scheme }); await panel.waitForTimeout(100);
  const b = await panel.locator('.message.assistant').last().boundingBox();
  await page.screenshot({ path: `polish3-${scheme}.png`, clip: { x: b.x, y: b.y + b.height - 70, width: 420, height: 210 }, scale: 'device' });
}
await context.close(); server.close();
