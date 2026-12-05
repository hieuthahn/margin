import { setup, ok } from '../harness.mjs';

const { context, page, panel, server, port } = await setup();
await page.evaluate(() => { document.querySelector('title')?.remove(); document.querySelector('h1')?.remove(); });
await panel.click('.preset:has-text("Tóm tắt")');
await panel.waitForFunction(() => !document.body.classList.contains('busy') && document.querySelector('.message.assistant .reply-actions'), null, { timeout: 20000 });
const line = await panel.$$eval('.message.meta', (metas) => metas.map((meta) => meta.textContent.trim()));
ok('a page without a title still names the page by its address', line.length === 1 && line[0].includes(`127.0.0.1:${port}`), JSON.stringify(line));
await context.close();
server.close();
