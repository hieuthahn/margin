import { setup, ok } from '../harness.mjs';
const { context, page, panel, server } = await setup({ model: 'tasks' });
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.waitForSelector('#send'); panel.on?.('console', (m) => console.log('LOG', m.text()));
await panel.evaluate(() => { const c = document.querySelector('#tools-chip'); c.textContent = 'Crest, Playwright, Filesystem, Github'; });
for (const w of [420, 340, 300, 260]) {
  await page.evaluate((w) => { document.querySelector('#crest').style.width = w + 'px'; }, w);
  await panel.waitForTimeout(150);
  const r = await panel.evaluate(() => { const tc = document.querySelector("#tools-chip"); console.log(tc.textContent, tc.getBoundingClientRect().width); const c = document.querySelector('#composer').getBoundingClientRect(); const s = document.querySelector('#send').getBoundingClientRect(); const t = document.querySelector('.composer-tools'); return { chip: tc.textContent.slice(0,20), cw: Math.round(tc.getBoundingClientRect().width), sx: tc.scrollWidth, send: Math.round(s.right), comp: Math.round(c.right), overflow: t.scrollWidth - t.clientWidth, sw: Math.round(s.width) }; });
  ok(`width ${w}: send stays inside the composer`, r.send <= r.comp - 4 && r.overflow <= 0 && r.sw === 30, JSON.stringify(r));
  await page.screenshot({ path: `narrowbar-${w}.png`, clip: { x: 900 - w, y: 700, width: w, height: 200 } });
}
await context.close(); server.close();
