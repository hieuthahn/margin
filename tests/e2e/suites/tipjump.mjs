import { setup, ok } from '../harness.mjs';
const { context, panel, server } = await setup();
await panel.click('.shortcut-dismiss').catch(() => {});
const targets = ['#toggle-history', '#close-panel', '#attach', '#mic', '#send', '#new-chat', '#mode-switch .dd-trigger', '#mic', '#attach', '#close-panel'];
await panel.evaluate(() => { document.getElementById('mic').hidden = false; });
await panel.fill('#prompt', 'x');
let worst = 0; const log = [];
for (const sel of targets) {
  if (!(await panel.locator(sel).isVisible())) continue;
  await panel.hover(sel); await panel.waitForTimeout(sel === targets[0] ? 400 : 60);
  const r = await panel.evaluate((sel) => { const t = document.querySelector('.tip'); const b = document.querySelector(sel).getBoundingClientRect(); const tr = t.getBoundingClientRect(); const centered = Math.min(Math.max(4, b.left + (b.width - tr.width) / 2), innerWidth - tr.width - 4); return { text: t.textContent, off: Math.round(Math.abs(tr.left - centered)), lines: Math.round(tr.height / 15) }; }, sel);
  log.push(`${sel}:${r.text}:${r.off}`); worst = Math.max(worst, r.off);
}
ok('every tooltip sits centered on its button while moving fast', worst <= 1, log.join(' | '));
await panel.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(['ghi chú'], 'ghi-chu.txt', { type: 'text/plain' })); document.getElementById('prompt').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
await panel.waitForSelector('#context-chips .context-chip:not(.is-page) .context-open:not([disabled])');
await panel.hover('#context-chips .context-chip:not(.is-page) .context-open'); await panel.waitForTimeout(300);
ok('attachment chip gets the quick tooltip', (await panel.textContent('.tip')) === 'Xem trước ghi-chu.txt' && await panel.$eval('.tip', (t) => t.matches(':popover-open')));
await panel.evaluate(() => { const b = document.getElementById('new-chat'); b.title = 'https://claude.ai/artifact/QRuMVTuQrVhXEQNfx8ysab?sk=TCpL3xEU5LXh12HkSLAmCA'; });
await panel.hover('#attach'); await panel.waitForTimeout(80); await panel.hover('#new-chat'); await panel.waitForTimeout(300);
ok('a long URL wraps inside its tooltip', await panel.$eval('.tip', (t) => t.textContent.startsWith('https://') && t.scrollWidth <= t.clientWidth + 1));
await context.close(); server.close();
