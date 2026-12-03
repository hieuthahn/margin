import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const now = Date.now();
await panel.evaluate(() => {
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  globalThis.requested = [];
  globalThis.failing = new Set(['recovers.test', 'stays-down.test']);
  globalThis.clockShift = 0;
  const realNow = Date.now.bind(Date);
  Date.now = () => realNow() + globalThis.clockShift;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...source,
    set (value) {
      globalThis.requested.push(value);
      const broken = value.includes('/_favicon/') && [...globalThis.failing].some((host) => value.includes(host));
      source.set.call(this, broken ? 'data:image/png;base64,AAAA' : value);
    },
  });
});
const requestsFor = (host) => panel.evaluate((wanted) => globalThis.requested.filter((href) => href.includes('/_favicon/') && href.includes(wanted)).length, host);
const rerender = async () => {
  await panel.click('#history-back');
  await openHistory(panel);
  await panel.waitForTimeout(1200);
};

await seed(sw, [
  conv({ title: 'Recovers', url: 'https://recovers.test/page', at: now - 1000 }),
  conv({ title: 'Stays down', url: 'https://stays-down.test/page', at: now - 2000 }),
]);
await openHistory(panel);
await panel.waitForTimeout(1500);
ok('an origin whose icon failed to load is requested once on the first render', await requestsFor('recovers.test') === 1 && await requestsFor('stays-down.test') === 1);

await panel.evaluate(() => globalThis.failing.delete('recovers.test'));
await rerender();
ok('a failed origin is not requested again on a render inside the retry interval', await requestsFor('recovers.test') === 1 && await requestsFor('stays-down.test') === 1);

await panel.evaluate(() => { globalThis.clockShift = 120_000; });
await rerender();
ok('a failed origin is requested again once the retry interval has passed', await requestsFor('recovers.test') === 2 && await requestsFor('stays-down.test') === 2, `${await requestsFor('recovers.test')} ${await requestsFor('stays-down.test')}`);

await rerender();
ok('an origin that loaded stops being requested', await requestsFor('recovers.test') === 2);
ok('an origin that fails again waits for a new retry interval', await requestsFor('stays-down.test') === 2);
await context.close(); server.close();
