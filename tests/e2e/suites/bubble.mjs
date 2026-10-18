import { setup, ok } from '../harness.mjs';
const { context, page, panel, server } = await setup({ model: 'm-a' });
await panel.click('.shortcut-dismiss').catch(() => {});
await page.emulateMedia({ colorScheme: 'dark' });
await panel.fill('#prompt', 'Rút ra các quyết định còn cần chốt?'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.reply-copy');
const contrast = await panel.$eval('.message.user', (m) => {
  const px = (c) => { const x = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); };
  const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const s = getComputedStyle(m); const a = lum(px(s.color)), b = lum(px(s.backgroundColor));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
});
ok('dark bubble text contrast is at least 4.5:1', contrast >= 4.5, contrast.toFixed(2));
ok('reply copy is icon only with a name', (await panel.textContent('.reply-copy')).trim() === '' && (await panel.getAttribute('.reply-copy', 'title')) === 'Sao chép');
await panel.hover('.reply-copy'); await panel.waitForTimeout(300);
ok('reply copy shows a tooltip', (await panel.textContent('.tip')) === 'Sao chép');
const b = await panel.locator('.message.user').boundingBox();
await page.screenshot({ path: 'bubble-dark.png', clip: { x: 480, y: b.y - 10, width: 420, height: 160 }, scale: 'device' });
await context.close(); server.close();
