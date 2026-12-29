import { createServer } from 'node:http';
import { ok, setup } from '../harness.mjs';

const { context, sw, page, server } = await setup();
const web = createServer((req, res) => {
  if (req.url !== '/never.gif') {
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Page</title>${req.url === '/blank' ? '<img src="/never.gif">' : '<p>Text</p>'}`);
  }
});
await new Promise((resolve) => web.listen(0, resolve));
const base = `http://127.0.0.1:${web.address().port}`;
await page.goto(`${base}/ready`);
const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url: `${url}/*` }))[0].id, base);
const clickToolbar = () => sw.evaluate(async (id) => chrome.action.onClicked.dispatch(await chrome.tabs.get(id)), tabId);
const isOpen = () => page.evaluate(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open') ?? false);
const opens = () => page.waitForFunction(() => document.querySelector('margin-sidebar')?.hasAttribute('data-open'), null, { timeout: 8000, polling: 20 }).then(() => true, () => false);

await clickToolbar();
const openedOnReady = await opens();
await page.goto(`${base}/blank`, { waitUntil: 'commit' });
await page.waitForTimeout(700);
const cameBackEarly = await isOpen();
await clickToolbar();
const openedOnBlank = await opens();
await clickToolbar();
await page.waitForTimeout(1500);
ok('a click made while the panel was still coming back never reopens a panel closed since', openedOnReady && !cameBackEarly && openedOnBlank && !await isOpen(), JSON.stringify({ openedOnReady, cameBackEarly, openedOnBlank, open: await isOpen() }));

await context.close();
server.close();
web.closeAllConnections();
web.close();
