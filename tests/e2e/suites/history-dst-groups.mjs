import { setup, ok, panelUrl } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, server } = await setup();
const zoned = await context.newPage();
const session = await context.newCDPSession(zoned);
await session.send('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
await zoned.clock.setFixedTime(new Date(Date.UTC(2026, 10, 5, 17)));
await seed(sw, [
  conv({ title: 'Week edge', at: Date.UTC(2026, 9, 29, 4, 30) }),
  conv({ title: 'Weekday edge', at: Date.UTC(2026, 9, 30, 4, 30) }),
  conv({ title: 'Month edge', at: Date.UTC(2026, 9, 6, 4, 30) }),
]);
await zoned.goto(await panelUrl(sw, 3));
await zoned.waitForSelector('.preset');
await openHistory(zoned);
const groupOf = (title) => zoned.$$eval('.history-group, .history-title', (all, wanted) => {
  let group = '';
  for (const element of all) {
    if (element.classList.contains('history-group')) {
      group = element.querySelector('.history-group-name').textContent;
    } else if (element.textContent === wanted) {
      return group;
    }
  }

  return null;
}, title);
const offset = await zoned.evaluate(() => new Date().getTimezoneOffset());
ok('the zone under test observes DST and the clock is fixed after the fall-back', offset === 300, String(offset));
ok('a chat from the first calendar day of the 7-day window stays in Last 7 days after a DST change', await groupOf('Week edge') === '7 ngày qua', String(await groupOf('Week edge')));
ok('a chat from the first calendar day of the 30-day window stays in Last 30 days after a DST change', await groupOf('Month edge') === '30 ngày qua', String(await groupOf('Month edge')));
const time = await zoned.$eval('.history-row[data-id="seed-2"] .history-time', (element) => element.textContent);
ok('a chat from 6 calendar days ago shows its weekday after a DST change', !/\d{2}[-/]\d{2}/.test(time), time);
await context.close(); server.close();
