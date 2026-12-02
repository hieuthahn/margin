import { setup, ok, panelUrl } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, server } = await setup();
await seed(sw, [conv({ title: 'Touch row', at: Date.now() - 1000 })]);
const touch = await context.newPage();
const session = await context.newCDPSession(touch);
await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
await touch.goto(await panelUrl(sw, 3));
await touch.waitForSelector('.preset');
await openHistory(touch);
const state = await touch.evaluate(() => {
  const time = document.querySelector('.history-row .history-time');
  const actions = document.querySelector('.history-row .history-actions');
  const a = time.getBoundingClientRect();
  const b = actions.getBoundingClientRect();

  return { touch: matchMedia('(hover: none)').matches, opacity: getComputedStyle(time).opacity, text: time.textContent, overlap: a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top };
});
ok('the emulation reports a touch screen', state.touch, JSON.stringify(state));
ok('the row time is visible on a touch screen and does not sit under the pin and delete buttons', state.opacity !== '0' && state.text.length > 0 && !state.overlap, JSON.stringify(state));
await context.close(); server.close();
