import { setup, ok } from '../harness.mjs';

const { context, sw, panel, server } = await setup({ storage: { barExpanded: true, role: ['developer'] } });
await sw.evaluate(() => chrome.storage.local.set({ skillPins: { summary: false, requirements: false, design: false, tasks: false } }));
await panel.waitForFunction(() => document.querySelectorAll('.preset-row .preset').length === 0 && document.querySelector('.preset-open'));
await panel.fill('#prompt', 'Câu một');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
await panel.waitForFunction(() => !document.body.classList.contains('busy'));
await panel.waitForTimeout(300);

const noPins = await panel.$$eval('.preset-row .preset', (pins) => pins.length);
ok('with every default unpinned the answer leaves the picker reachable', noPins === 0 && await panel.$eval('.preset-open', (opener) => opener.getBoundingClientRect().height > 0), String(noPins));

await panel.click('.preset-open');
await panel.waitForSelector('.preset-tray:not(.is-leaving) .preset-run');
await panel.waitForTimeout(400);
const open = await panel.evaluate(() => {
  const opener = document.querySelector('.preset-open').getBoundingClientRect();
  const tray = document.querySelector('.preset-tray').getBoundingClientRect();
  const runs = [...document.querySelectorAll('.preset-tray .preset-run')].map((run) => run.getBoundingClientRect());

  return { openerTop: opener.top, trayTop: tray.top, trayBottom: tray.bottom, lowest: Math.max(...runs.map((box) => box.bottom)) };
});
ok('in a chat the list stays above its opener and inside the window', open.trayTop >= 0 && open.trayBottom <= open.openerTop && open.lowest <= open.openerTop, JSON.stringify(open));

await panel.press('.preset-search', 'Escape');
await panel.waitForFunction(() => !document.querySelector('.preset-tray'), null, { timeout: 3000 });
await panel.waitForTimeout(300);
const closed = await panel.evaluate(() => ({ opacity: getComputedStyle(document.querySelector('.preset-row')).opacity, opener: document.querySelector('.preset-open').getBoundingClientRect().height }));
ok('after the list closes the row stays in view', closed.opacity === '1' && closed.opener > 0, JSON.stringify(closed));
await context.close();
server.close();
