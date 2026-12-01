import { setup, ok } from '../harness.mjs';

const { context, sw, panel, server } = await setup({ storage: { barExpanded: true, role: ['developer'] } });
await sw.evaluate(() => chrome.storage.local.set({ skillPins: { summary: false, requirements: false, design: false, tasks: false } }));
await panel.waitForFunction(() => document.querySelectorAll('.preset-pins .preset').length === 0 && document.querySelector('.preset-group'));
await panel.fill('#prompt', 'Câu một');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
await panel.waitForFunction(() => !document.body.classList.contains('busy'));
await panel.waitForTimeout(300);

const noPins = await panel.$$eval('.preset-pins .preset', (pins) => pins.length);
ok('with every default unpinned the answer leaves the sets reachable', noPins === 0 && await panel.$eval('.preset-group', (toggle) => toggle.getBoundingClientRect().height > 0), String(noPins));

await panel.click('.preset-group');
await panel.waitForSelector('.preset-tray:not(.is-leaving) .preset-item');
await panel.waitForTimeout(500);
await panel.evaluate(() => document.querySelector('.preset-tray .preset-pin').click());
await panel.waitForSelector('.preset-pins:not([hidden]) .preset');
await panel.waitForTimeout(500);

const open = await panel.evaluate(() => {
  const toggle = document.querySelector('.preset-group').getBoundingClientRect();
  const tray = document.querySelector('.preset-tray').getBoundingClientRect();
  const items = [...document.querySelectorAll('.preset-tray .preset-item')].map((item) => item.getBoundingClientRect());

  return { toggleHeight: toggle.height, toggleTop: toggle.top, trayBottom: tray.bottom, topmost: Math.min(...items.map((box) => box.top)), lowest: Math.max(...items.map((box) => box.bottom)) };
});
ok('pinning from an open tray keeps the group button where the tray hangs', open.toggleHeight > 0, JSON.stringify(open));
ok('the open tray stays above its group button and inside the window', open.topmost >= 0 && open.lowest <= open.toggleTop && open.trayBottom > 0, JSON.stringify(open));

await panel.press('.preset-group', 'Escape');
await panel.waitForFunction(() => !document.querySelector('.preset-tray'), null, { timeout: 3000 });
await panel.waitForTimeout(300);
const closed = await panel.evaluate(() => {
  const pins = document.querySelector('.preset-pins');
  const first = pins.querySelector('.preset').getBoundingClientRect();

  return { opacity: getComputedStyle(pins).opacity, pinCount: pins.querySelectorAll('.preset').length, pinHeight: first.height, groups: getComputedStyle(document.querySelector('.preset-groups')).display };
});
ok('after the tray closes the new pin shows and the groups row folds away', closed.opacity === '1' && closed.pinCount === 1 && closed.pinHeight > 0 && closed.groups === 'none', JSON.stringify(closed));
await context.close();
server.close();
