import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'suggest' });
await panel.fill('#prompt', 'Viết dài');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
await sw.evaluate(async () => {
  const { providers } = await chrome.storage.local.get('providers');
  await chrome.storage.local.set({ providers: providers.map((provider) => ({ ...provider, defaultModel: 'slow' })) });
});
await panel.waitForTimeout(300);
await panel.fill('#prompt', 'Viết tiếp');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => {
  const thread = document.querySelector('#thread');

  return thread.scrollHeight > thread.clientHeight + 200 && document.querySelector('.message.assistant .stream-tail');
}, null, { timeout: 15000 });
const distance = () => panel.evaluate(() => {
  const thread = document.querySelector('#thread');

  return thread.scrollHeight - thread.scrollTop - thread.clientHeight;
});
const box = await panel.locator('#thread').boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.wheel(0, -30);
await panel.waitForTimeout(500);
const afterSmallWheel = await distance();
const streaming = await panel.evaluate(() => Boolean(document.querySelector('.message.assistant .stream-tail')));
ok('a small wheel up while streaming stops the thread from following', streaming && afterSmallWheel >= 25, JSON.stringify({ streaming, afterSmallWheel }));
const top = await panel.evaluate(() => document.querySelector('#thread').scrollTop);
await panel.waitForTimeout(500);
ok('the view stays where the reader left it', await panel.evaluate(() => document.querySelector('#thread').scrollTop) === top);
ok('the jump button offers a way back down', await panel.evaluate(() => document.getElementById('jump')?.classList.contains('visible')));
await page.mouse.wheel(0, 100000);
await panel.waitForTimeout(800);
ok('scrolling back to the bottom resumes following', await distance() < 8, String(await distance()));

const late = await panel.evaluate(async () => {
  const thread = document.querySelector('#thread');
  const frames = async (count) => {
    for (let frame = 0; frame < count; frame += 1) {
      await new Promise((resolve) => { requestAnimationFrame(resolve); });
    }
  };
  const grow = () => {
    const filler = document.createElement('div');
    filler.style.cssText = 'height:60px;flex:none';
    thread.append(filler);
  };
  const distanceNow = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight;
  grow();
  await Promise.resolve();
  const pulled = distanceNow();
  thread.dispatchEvent(new WheelEvent('wheel', { deltaY: -30, bubbles: true }));
  await frames(4);
  const released = document.getElementById('jump').classList.contains('visible');
  grow();
  await frames(4);

  return { pulled, released, distance: distanceNow() };
});
ok('a wheel up right after new text pulled the view down still stops the thread from following', late.pulled < 1 && late.released && late.distance >= 59, JSON.stringify(late));

// Text that arrives before the scroll event moves the bottom away from the finger, so the reply must be complete.
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 30000 });
await panel.waitForTimeout(300);
const touched = await panel.evaluate(async () => {
  const thread = document.querySelector('#thread');
  const jump = document.getElementById('jump');
  const frames = async (count) => {
    for (let frame = 0; frame < count; frame += 1) {
      await new Promise((resolve) => { requestAnimationFrame(resolve); });
    }
  };
  const touch = (type, clientY) => thread.dispatchEvent(new TouchEvent(type, { touches: [new Touch({ identifier: 1, target: thread, clientY })], bubbles: true }));
  touch('touchstart', 100);
  touch('touchmove', 200);
  thread.scrollTop -= 100;
  await frames(4);
  const released = jump.classList.contains('visible');
  thread.scrollTop = thread.scrollHeight;
  touch('touchmove', 170);
  await frames(4);

  return { released, following: !jump.classList.contains('visible') };
});
ok('a finger that drags back to the bottom resumes following', touched.released && touched.following, JSON.stringify(touched));

await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 30000 });
await panel.evaluate(() => {
  const thread = document.querySelector('#thread');
  thread.scrollTop = thread.scrollHeight;
});
await panel.fill('#prompt', 'Viết nữa');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy') && [...document.querySelectorAll('.message.assistant')].at(-1).textContent.includes('t3'), null, { timeout: 15000 });
const shrunk = await panel.evaluate(async () => {
  const thread = document.querySelector('#thread');
  const frames = async (count) => {
    for (let frame = 0; frame < count; frame += 1) {
      await new Promise((resolve) => { requestAnimationFrame(resolve); });
    }
  };
  const filler = document.createElement('div');
  filler.style.cssText = 'height:60px;flex:none';
  thread.append(filler);
  await frames(4);
  thread.dispatchEvent(new WheelEvent('wheel', { deltaY: -30, bubbles: true }));
  thread.scrollTop -= 30;
  await frames(1);
  filler.remove();
  await frames(4);

  return { streaming: document.body.classList.contains('busy'), released: document.getElementById('jump').classList.contains('visible') };
});
ok('a reply that gets shorter under a reader who scrolled up does not resume following', shrunk.streaming && shrunk.released, JSON.stringify(shrunk));

await context.close();
server.close();
