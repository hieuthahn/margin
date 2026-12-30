import { readFile } from 'node:fs/promises';
import { setup, ok, panelUrl } from '../harness.mjs';
import { fixturesDir } from '../paths.mjs';

const { context, sw, page, server, chats } = await setup();
const watch = await readFile(`${fixturesDir}/youtube-watch.html`, 'utf8');
await context.route('https://www.youtube.com/**', (route) => {
  if (route.request().url().includes('/api/timedtext')) {
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ events: [{ tStartMs: 5000, segs: [{ utf8: 'CAP-ALPHA xin chào' }] }] }) });
  }

  return route.fulfill({ contentType: 'text/html', body: watch });
});
const videoUrl = 'https://www.youtube.com/watch?v=yt-comments';
await page.goto(videoUrl);
await page.waitForTimeout(300);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');
await page.evaluate(() => window.scrollTo(0, 40));
const scrollBefore = await page.evaluate(() => window.scrollY);
ok('the video page starts with no comments loaded', await page.evaluate(() => document.querySelectorAll('ytd-comment-thread-renderer').length === 0));

const before = chats().length;
await panel.fill('#prompt', 'Người xem nói gì về video?');
await panel.press('#prompt', 'Enter');
for (let wait = 0; chats().length === before && wait < 200; wait++) await panel.waitForTimeout(100);
const sent = JSON.stringify(chats().at(-1)?.json.messages ?? []);

ok('the transcript still arrives', sent.includes('CAP-ALPHA'), sent.slice(0, 300));
ok('the first batch of comments arrives', ['YT-C0-1', 'YT-C0-3'].every((mark) => sent.includes(mark)), sent.slice(-600));
ok('one extra batch of comments arrives', ['YT-C1-1', 'YT-C1-3'].every((mark) => sent.includes(mark)));
ok('only one extra batch is loaded', !sent.includes('YT-C2'));
ok('each comment keeps its author, likes and reply count', sent.includes('@nguoi12') && sent.includes('12 likes') && sent.includes('2 phản hồi'));
ok('replies nested in each comment arrive', ['YT-R0-1-1', 'YT-R0-3-3', 'YT-R1-2-2'].every((mark) => sent.includes(mark)), sent.slice(-800));
ok('each reply sits under its own comment with its author', sent.indexOf('YT-C0-3') < sent.indexOf('YT-R0-3-1') && sent.indexOf('YT-R0-3-1') < sent.indexOf('YT-C1-1') && sent.includes('@traloi033'));
ok('replies from the unread third batch do not appear', !sent.includes('YT-R2'));
ok('comments come after the transcript', sent.indexOf('CAP-ALPHA') < sent.indexOf('YT-C0-1'));
ok('the page scrolls back to where it was', Math.abs(await page.evaluate(() => window.scrollY) - scrollBefore) <= 1);
ok('the page did not navigate', page.url() === videoUrl);

/**
 * Ask about another video in a new panel and tell what was sent and how long the page was read.
 * @param {string} id
 * @returns {Promise<{ text: string, took: number }>}
 */
async function askAbout (id) {
  await page.goto(`https://www.youtube.com/watch?v=${id}`);
  await page.waitForTimeout(300);
  await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
  const next = await (await page.waitForSelector('#crest')).contentFrame();
  await next.waitForSelector('.preset, .message');
  const count = chats().length;
  await next.fill('#prompt', 'Người xem nói gì?');
  const startedAt = Date.now();
  await next.press('#prompt', 'Enter');
  for (let wait = 0; chats().length === count && wait < 400; wait += 1) {
    await next.waitForTimeout(50);
  }

  return { text: JSON.stringify(chats().at(-1).json.messages.at(-1)), took: Date.now() - startedAt };
}
const off = await askAbout('yt-comments-off');
ok('a video whose comments are off is read without waiting for them', off.text.includes('CAP-ALPHA') && off.took < 3500, `${off.took} ms`);
const after = await askAbout('yt-after-off');
ok('the message of the video before does not hide the comments that load after it', ['YT-C0-1', 'YT-C1-3', 'YT-R1-3-3'].every((mark) => after.text.includes(mark)), `${after.took} ms ${after.text.slice(-200)}`);

await context.close();
server.close();
