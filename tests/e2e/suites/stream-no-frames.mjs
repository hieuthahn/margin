import { setup, ok } from '../harness.mjs';

const { context, panel, server } = await setup({ model: 'slow' });
await panel.evaluate(() => {
  window.requestAnimationFrame = () => 1;
  window.cancelAnimationFrame = () => {};
});
await panel.fill('#prompt', 'Reply while the tab draws no frames');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
const idle = await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 }).then(() => true, () => false);
ok('a reply finishes while the panel draws no animation frames', idle);
const reply = await panel.evaluate(() => [...document.querySelectorAll('.message.assistant')].at(-1)?.textContent ?? '');
ok('the finished reply shows every streamed word', reply.includes('t0') && reply.includes('t49'), reply.slice(0, 120));
await context.close(); server.close();
