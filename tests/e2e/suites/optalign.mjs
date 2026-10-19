import { setup, ok, ext } from '../harness.mjs';
const { context, server } = await setup();
const page = await context.newPage();
await page.setViewportSize({ width: 700, height: 900 });
await page.goto(`chrome-extension://${ext}/options.html#tools`);
await page.click('#add-tool'); await page.waitForTimeout(300);
const rows = await page.$$eval('.provider-body', (bodies) => bodies.filter((b) => !b.hidden).map((b) => {
  const fields = [...b.querySelectorAll(':scope > .field')].map((f) => { const c = f.querySelector('input, textarea, .dd'); const r = c?.getBoundingClientRect(); const fr = f.getBoundingClientRect(); return r ? { top: Math.round(fr.top), bottom: Math.round(r.bottom), ctrlTop: Math.round(r.top) } : null; }).filter(Boolean);
  const byRow = {}; for (const f of fields) (byRow[f.top] ??= []).push(f.bottom);
  return Object.values(byRow).filter((r) => r.length > 1).map((r) => Math.max(...r) - Math.min(...r));
}));
console.log(JSON.stringify(rows));
ok('fields sharing a row end at the same line', rows.flat().every((d) => d <= 1), JSON.stringify(rows));
const tool = await page.locator('.tool-body:not([hidden])').first();
await tool.screenshot({ path: 'optalign.png' });
await context.close(); server.close();
