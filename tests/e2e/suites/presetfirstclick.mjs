import { setup, ok } from '../harness.mjs';

const { context, page, panel, server, chats } = await setup();
await panel.waitForTimeout(800);
await panel.evaluate(() => { window.firstPreset = document.querySelector('.preset'); });
const box = await (await panel.$('.preset')).boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await panel.evaluate(() => window.dispatchEvent(new Event('focus')));
await panel.waitForTimeout(400);
const steady = await panel.evaluate(() => document.querySelector('.preset') === window.firstPreset);
ok('the skill button stays the same node when the panel gains focus', steady);
const moved = await (await panel.$('.preset')).boundingBox();
const [centerX, centerY] = [moved.x + moved.width / 2, moved.y + moved.height / 2];
ok('the skill button stays under the pointer when the panel gains focus', centerX > box.x && centerX < box.x + box.width && centerY > box.y && centerY < box.y + box.height, JSON.stringify({ box, moved }));
await page.mouse.up();
await panel.waitForTimeout(800);
ok('the first click on the skill button runs it', chats().length === 1, `chats=${chats().length}`);

await context.close();
server.close();
