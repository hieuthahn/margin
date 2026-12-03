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
  globalThis.realIcon = realIcon;
  globalThis.recoversDown = true;
  globalThis.failedAt = Date.now();
  globalThis.virtualNow = globalThis.failedAt;
  globalThis.errorsLanded = 0;
  Date.now = () => globalThis.virtualNow;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...source,
    set (value) {
      let served = value;
      if (value.includes('/_favicon/') && value.includes('recovers.test')) {
        if (globalThis.recoversDown) {
          this.addEventListener('error', () => { globalThis.errorsLanded += 1; }, { once: true });
          setTimeout(() => {
            globalThis.virtualNow += 5000;
            globalThis.failedAt = globalThis.virtualNow;
            source.set.call(this, 'data:image/png;base64,AAAA');
          }, 1150);

          return;
        }
        served = realIcon;
      }
      source.set.call(this, served);
    },
  });
});
const mark = () => panel.$$eval('.history-row', (rows) => rows.map((row) => ({ text: row.querySelector('.history-fav').textContent, hasIcon: row.querySelector('.history-fav').classList.contains('has-icon') })));
const iconImages = () => panel.$$eval('.history-fav img', (images) => images.map((image) => ({ src: image.src === globalThis.realIcon, width: image.naturalWidth, parent: image.parentElement.classList.contains('history-fav'), siblings: image.parentElement.childNodes.length })));
const secondsAfterFailure = (seconds) => panel.evaluate((offset) => { globalThis.virtualNow = globalThis.failedAt + offset * 1000; }, seconds);
const rerender = async () => {
  await panel.click('#history-back');
  await openHistory(panel);
  await panel.waitForTimeout(1500);
};

await seed(sw, [conv({ title: 'Recovers', url: 'https://recovers.test/page', at: now - 1000 })]);
await openHistory(panel);
await panel.waitForFunction(() => globalThis.errorsLanded === 1);
await panel.waitForTimeout(500);
ok('a site whose icon fails to load shows its letter', JSON.stringify(await mark()) === JSON.stringify([{ text: 'R', hasIcon: false }]), JSON.stringify(await mark()));

await panel.evaluate(() => { globalThis.recoversDown = false; });
await rerender();
ok('the letter stays on a render inside the retry interval', JSON.stringify(await mark()) === JSON.stringify([{ text: 'R', hasIcon: false }]), JSON.stringify(await mark()));

await secondsAfterFailure(29);
await rerender();
ok('the letter stays 29 seconds after the failure', JSON.stringify(await mark()) === JSON.stringify([{ text: 'R', hasIcon: false }]) && (await iconImages()).length === 0, JSON.stringify(await mark()));

await secondsAfterFailure(31);
await rerender();
const recovered = await mark();
ok('the icon replaces the letter after the retry interval once the icon loads', recovered.length === 1 && recovered[0].hasIcon && recovered[0].text === '', JSON.stringify(recovered));
const images = await iconImages();
ok('the retried icon is rendered as an image 31 seconds after the failure', images.length === 1 && images[0].src && images[0].width === 32 && images[0].parent && images[0].siblings === 1, JSON.stringify(images));
await context.close(); server.close();
