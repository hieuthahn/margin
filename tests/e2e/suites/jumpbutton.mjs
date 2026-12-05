import { setup, ok } from '../harness.mjs';

const { context, page, panel, server } = await setup();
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
const fill = (count, height) => panel.evaluate(({ count, height }) => {
  const thread = document.getElementById('thread');
  for (let i = 0; i < count; i += 1) {
    const filler = document.createElement('div');
    filler.className = 'message meta';
    filler.style.cssText = `height:${height}px;margin:0;padding:0`;
    thread.append(filler);
  }
  thread.scrollTop = thread.scrollHeight;
}, { count, height }).then(() => panel.waitForTimeout(200));
const clear = () => panel.evaluate(() => document.querySelectorAll('#thread .message.meta').forEach((filler) => filler.remove()));

await panel.evaluate(() => {
  const thread = document.getElementById('thread');
  while (thread.scrollHeight <= thread.clientHeight) {
    const filler = document.createElement('div');
    filler.className = 'message meta';
    filler.style.cssText = 'height:10px;margin:0;padding:0';
    thread.append(filler);
  }
  thread.lastElementChild.style.height = '30px';
  thread.scrollTop = thread.scrollHeight;
});
await panel.waitForTimeout(200);
const slight = await panel.$eval('#thread', (thread) => thread.scrollHeight - thread.clientHeight);
await scrollUp();
await panel.waitForTimeout(200);
ok('scrolling up a thread that overflows by a little still shows the jump button', slight > 0 && slight < 48 && await visible(), String(slight));
await clear();
await panel.waitForTimeout(200);

await fill(40, 30);
await scrollUp();
await panel.$eval('#thread', (thread) => { thread.scrollTop = 0; });
await panel.waitForTimeout(200);
await panel.evaluate(() => { document.getElementById('chat-view').hidden = true; });
await fill(1, 30);
await panel.waitForTimeout(200);
await panel.evaluate(() => { document.getElementById('chat-view').hidden = false; });
await panel.waitForTimeout(200);
ok('content added while the chat view is hidden keeps the reader off the bottom', await visible() && await panel.$eval('#thread', (thread) => thread.scrollTop) < 10);
await clear();
await panel.waitForTimeout(200);

const frame = await page.$('#crest');
await frame.evaluate((element) => { element.style.height = '500px'; });
await fill(12, 30);
await scrollUp();
await panel.$eval('#thread', (thread) => { thread.scrollTop = 0; });
await panel.waitForTimeout(200);
const before = await visible();
await frame.evaluate((element) => { element.style.height = '100vh'; });
await panel.waitForTimeout(300);
const tall = await panel.evaluate(() => ({ overflow: document.getElementById('thread').scrollHeight - document.getElementById('thread').clientHeight, visible: document.getElementById('jump').classList.contains('visible') }));
ok('growing the window until nothing scrolls hides the jump button', before && tall.overflow <= 0 && !tall.visible, JSON.stringify({ before, ...tall }));
await frame.evaluate((element) => { element.style.height = '500px'; });
await clear();
await fill(30, 30);
await panel.$eval('#thread', (thread) => { thread.scrollTop = thread.scrollHeight - thread.clientHeight - 200; });
await scrollUp();
await panel.waitForTimeout(200);
const raised = await visible();
await panel.evaluate(() => {
  const thread = document.getElementById('thread');
  const fillers = [...thread.querySelectorAll('.message.meta')];
  let index = fillers.length - 1;
  while (thread.scrollHeight - thread.clientHeight > 20 && index >= 0) {
    fillers[index].remove();
    index -= 1;
  }
});
await panel.waitForTimeout(300);
const collapsed = await panel.evaluate(() => {
  const thread = document.getElementById('thread');
  return { overflow: thread.scrollHeight - thread.clientHeight, distance: thread.scrollHeight - thread.scrollTop - thread.clientHeight, visible: document.getElementById('jump').classList.contains('visible') };
});
ok('collapsing content until the view sits at the bottom hides the button', raised && collapsed.overflow > 0 && collapsed.overflow <= 20 && !collapsed.visible, JSON.stringify({ raised, ...collapsed }));
await context.close();
server.close();
