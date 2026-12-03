import { setup, ok, ext } from '../harness.mjs';
const { context, sw, server } = await setup();
await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'chatgpt', enabled: true }, { id: 'ds', enabled: true }], cliModels: { chatgpt: [{ id: 'gpt-6-luna', displayName: 'GPT-6 Luna', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' }], fetchedAt: Date.now() } }));
const opt = await context.newPage();
await opt.setViewportSize({ width: 760, height: 900 });
await opt.goto(`chrome-extension://${ext}/options.html#tasks`);
await opt.waitForSelector('.effort-track');
const row = opt.locator('.task[data-task="summary"] .route').first();
const track = row.locator('.effort-track');
const geo = await row.evaluate((r) => { const dd = r.querySelector('.dd').getBoundingClientRect(); const t = r.querySelector('.effort-track').getBoundingClientRect(); return { ddW: Math.round(dd.width), tW: Math.round(t.width), ddMid: Math.round(dd.top + dd.height / 2), tMid: Math.round(t.top + t.height / 2), ddH: Math.round(dd.height), tH: Math.round(t.height) }; });
ok('model and effort share one row, centered and balanced', Math.abs(geo.ddMid - geo.tMid) <= 1 && geo.ddH === geo.tH && Math.abs(geo.ddW - (geo.tW + 70)) <= 2, JSON.stringify(geo));
const knobX = () => track.evaluate((t) => { const k = t.querySelector('.effort-knob').getBoundingClientRect(); return Math.round(k.left + k.width / 2 - t.getBoundingClientRect().left - 11); });
const box = await track.boundingBox();
const stepX = (i) => box.x + 11 + (box.width - 22) * i / 3;
// click the last dot: knob glides
await track.evaluate((t) => new Promise((ready) => {
  const knob = t.querySelector('.effort-knob');
  const at = () => Math.round(knob.getBoundingClientRect().left + knob.getBoundingClientRect().width / 2 - t.getBoundingClientRect().left - 11);
  const target = Math.round(t.getBoundingClientRect().width - 22);
  const samples = [];
  const started = performance.now();
  window.glideSamples = new Promise((done) => {
    const tick = () => {
      samples.push(at());
      if (samples.at(-1) === target || performance.now() - started > 3000) {
        done(samples);
      } else {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(() => {
      ready();
      tick();
    });
  });
}));
await opt.mouse.click(stepX(3), box.y + 16);
const samples = await opt.evaluate(() => window.glideSamples);
await opt.waitForFunction(() => document.querySelector('.task[data-task="summary"] .route .effort-knob').getAnimations().length === 0);
const end = await knobX();
const mid = samples.find((x) => x !== samples[0] && x > 10 && x < end - 5);
ok('clicking a step glides the knob there', mid !== undefined && end === Math.round(box.width - 22), `samples ${samples.join(',')} end ${end}`);
ok('label and value follow', (await row.locator('output').textContent()) === 'Extra high' || (await row.locator('input').inputValue()) === '3', await row.locator('output').textContent());
// drag continuously
await opt.mouse.move(stepX(3), box.y + 16); await opt.mouse.down();
await opt.mouse.move(stepX(1.4), box.y + 16, { steps: 8 });
await opt.waitForTimeout(50);
const dragging = await knobX(); 
ok('while dragging the knob follows the pointer between steps', Math.abs(dragging - Math.round((box.width - 22) * 1.4 / 3)) <= 3, `${dragging}`);
ok('label shows the nearest step live', (await row.locator('output').textContent()) === 'Medium');
await opt.mouse.up(); await opt.waitForTimeout(400);
ok('release snaps to the nearest step', (await knobX()) === Math.round((box.width - 22) / 3), `${await knobX()}`);
// keyboard
await row.locator('input').focus(); await opt.keyboard.press('ArrowLeft'); await opt.waitForTimeout(400);
ok('arrow keys move one step', (await knobX()) === 0 && (await row.locator('output').textContent()) === 'Low');
ok('focus ring shows on the knob', await track.evaluate((t) => getComputedStyle(t.querySelector('.effort-knob')).boxShadow.includes('0px 0px 0px 4px')));
// hover dot
await opt.mouse.move(stepX(2), box.y + 16); await opt.waitForTimeout(200);
ok('hovering lights the nearest dot', await track.evaluate((t) => t.querySelectorAll('.effort-dot')[2].classList.contains('is-hover')));
await row.locator('input').blur(); await opt.mouse.move(0, 0);
for (const scheme of ['light', 'dark']) { await opt.emulateMedia({ colorScheme: scheme }); await opt.waitForTimeout(100); await row.screenshot({ path: `effortux-${scheme}.png` }); }
await opt.setViewportSize({ width: 480, height: 900 }); await opt.waitForTimeout(200);
await row.screenshot({ path: 'effortux-narrow.png' });
await opt.mouse.move(0, 0); await opt.waitForTimeout(300);
await track.hover({ position: { x: 5, y: 16 } });
await opt.waitForSelector('.tip', { state: 'visible', timeout: 3000 }).catch(() => {});
const tip = await opt.evaluate(() => [...document.querySelectorAll('.tip')].map((e) => e.textContent).join('|'));
ok('hovering the slider shows a short explanation', tip.startsWith('Model suy nghĩ kỹ đến đâu') && tip.length < 90, tip);
await opt.mouse.down(); await opt.mouse.move((await track.boundingBox()).x + 60, (await track.boundingBox()).y + 16, { steps: 5 }); await opt.waitForTimeout(700);
ok('tooltip stays hidden while dragging', await opt.evaluate(() => ![...document.querySelectorAll('.tip')].some((e) => e.matches(':popover-open'))));
await opt.mouse.up();
await opt.screenshot({ path: 'effort-tip.png', clip: await track.evaluate((t) => { const r = t.getBoundingClientRect(); return { x: Math.max(0, r.x - 120), y: r.y - 70, width: 460, height: 120 }; }) });
await context.close(); server.close();
