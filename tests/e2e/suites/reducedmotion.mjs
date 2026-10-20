import { setup, ok } from '../harness.mjs';
const { context, page, panel, server } = await setup();
const pulses = () => panel.evaluate(() => {
  const mic = document.querySelector('.mic');
  const dot = document.querySelector('.history-busy');
  mic.classList.add('is-listening');
  document.body.classList.add('busy');
  const result = { mic: getComputedStyle(mic).animationName, busy: getComputedStyle(dot).animationName, micRing: getComputedStyle(mic).boxShadow };
  mic.classList.remove('is-listening');
  document.body.classList.remove('busy');

  return result;
});
await page.emulateMedia({ reducedMotion: 'no-preference' });
const moving = await pulses();
ok('the mic and busy dots pulse when motion is allowed', moving.mic === 'mic-pulse' && moving.busy === 'busy-pulse', JSON.stringify(moving));
await page.emulateMedia({ reducedMotion: 'reduce' });
const still = await pulses();
ok('reduced motion stops the listening mic pulse', still.mic === 'none', JSON.stringify(still));
ok('reduced motion stops the busy dot pulse', still.busy === 'none', JSON.stringify(still));
ok('a still mic keeps a ring so listening stays visible', still.micRing.includes('0px 0px 0px 4px') && !/\/ 0\)/.test(still.micRing), still.micRing);
await context.close(); server.close();
