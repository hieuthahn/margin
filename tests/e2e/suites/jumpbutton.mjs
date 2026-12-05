import { setup, ok } from '../harness.mjs';

const { context, panel, server } = await setup();
const visible = () => panel.$eval('#jump', (jump) => jump.classList.contains('visible'));
const scrollUp = () => panel.evaluate(() => {
  const thread = document.getElementById('thread');
  thread.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
  thread.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  const touch = new Touch({ identifier: 1, target: thread, clientY: 100 });
  thread.dispatchEvent(new TouchEvent('touchstart', { touches: [touch], bubbles: true }));
  thread.dispatchEvent(new TouchEvent('touchmove', { touches: [new Touch({ identifier: 1, target: thread, clientY: 200 })], bubbles: true }));
});

await panel.fill('#prompt', 'Câu ngắn');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
await panel.waitForFunction(() => !document.body.classList.contains('busy'));
const short = await panel.$eval('#thread', (thread) => thread.scrollHeight - thread.clientHeight);
await scrollUp();
await panel.waitForTimeout(200);
ok('scrolling up a thread that does not overflow keeps the jump button hidden', short <= 0 && !(await visible()), String(short));

await panel.evaluate(() => {
  const thread = document.getElementById('thread');
  for (let i = 0; i < 40; i += 1) {
    const filler = document.createElement('div');
    filler.className = 'message meta';
    filler.textContent = `Dòng ${i}`;
    thread.append(filler);
  }
  thread.scrollTop = thread.scrollHeight;
});
await panel.waitForTimeout(100);
await scrollUp();
await panel.$eval('#thread', (thread) => { thread.scrollTop = 0; });
await panel.waitForTimeout(200);
ok('scrolling up a long thread shows the jump button', await visible());
await panel.evaluate(() => document.querySelectorAll('#thread .message.meta').forEach((filler) => filler.remove()));
await panel.waitForTimeout(200);
const after = await panel.evaluate(() => ({ overflow: document.getElementById('thread').scrollHeight - document.getElementById('thread').clientHeight, visible: document.getElementById('jump').classList.contains('visible') }));
ok('the jump button hides once the thread no longer overflows', after.overflow <= 0 && !after.visible, JSON.stringify(after));
await context.close();
server.close();
