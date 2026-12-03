import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const now = Date.now();
await panel.evaluate(() => {
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const context2d = canvas.getContext('2d');
  context2d.fillStyle = '#d02020';
  context2d.fillRect(0, 0, 32, 32);
  const realIcon = canvas.toDataURL('image/png');
  globalThis.recoversDown = true;
  globalThis.clockShift = 0;
  const realNow = Date.now.bind(Date);
  Date.now = () => realNow() + globalThis.clockShift;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...source,
    set (value) {
      let served = value;
      if (value.includes('/_favicon/') && value.includes('recovers.test')) {
        served = globalThis.recoversDown ? 'data:image/png;base64,AAAA' : realIcon;
      }
      source.set.call(this, served);
    },
  });
});
const mark = () => panel.$$eval('.history-row', (rows) => rows.map((row) => ({ text: row.querySelector('.history-fav').textContent, hasIcon: row.querySelector('.history-fav').classList.contains('has-icon') })));
const rerender = async () => {
  await panel.click('#history-back');
  await openHistory(panel);
  await panel.waitForTimeout(1500);
};

await seed(sw, [conv({ title: 'Recovers', url: 'https://recovers.test/page', at: now - 1000 })]);
await openHistory(panel);
await panel.waitForTimeout(1500);
ok('a site whose icon fails to load shows its letter', JSON.stringify(await mark()) === JSON.stringify([{ text: 'R', hasIcon: false }]), JSON.stringify(await mark()));

await panel.evaluate(() => { globalThis.recoversDown = false; });
await rerender();
ok('the letter stays on a render inside the retry interval', JSON.stringify(await mark()) === JSON.stringify([{ text: 'R', hasIcon: false }]), JSON.stringify(await mark()));

await panel.evaluate(() => { globalThis.clockShift = 120_000; });
await rerender();
const recovered = await mark();
ok('the icon replaces the letter after the retry interval once the icon loads', recovered.length === 1 && recovered[0].hasIcon && recovered[0].text === '', JSON.stringify(recovered));
await context.close(); server.close();
