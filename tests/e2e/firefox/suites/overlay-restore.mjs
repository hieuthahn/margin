import { createServer } from 'node:http';
import { ok, setup, sleep } from '../harness.mjs';

const LOAD_MS = 3000;
const server = createServer((req, res) => {
  if (req.url.startsWith('/slow.gif')) {
    setTimeout(() => res.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' }).end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64')), LOAD_MS);
  } else {
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Slow</title><p>Text</p><img src="/slow.gif">');
  }
});
await new Promise((resolve) => server.listen(0, resolve));
const slowPage = `http://127.0.0.1:${server.address().port}/`;
const h = await setup();
const state = () => h.page.evaluate(() => ({ ready: document.readyState, hosts: document.querySelectorAll('margin-sidebar').length, open: Boolean(document.querySelector('margin-sidebar')?.hasAttribute('data-open')) }));
const openState = async (tries = 60) => {
  let current = await state();
  for (let turn = 0; turn < tries && !current.open; turn += 1) {
    await sleep(100);
    current = await state();
  }

  return current;
};

try {
  await h.openOverlay();
  await h.send('browsingContext.navigate', { context: h.page.context, url: slowPage, wait: 'none' });
  await h.page.waitFor((url) => location.href === url, [slowPage]);
  const early = await state();
  ok('the page has no panel while it loads, since Firefox would restart it on the move out of the body', early.hosts === 0 && early.ready !== 'complete', JSON.stringify(early));
  await h.page.waitFor(() => document.readyState === 'complete');
  await sleep(800);
  const late = await state();
  ok('the loaded page holds one open panel', late.open && late.hosts === 1, JSON.stringify(late));
  const panel = await h.panelFrame();
  ok('the panel that came back works', await panel.evaluate(() => Boolean(document.querySelector('#prompt[contenteditable="true"]'))));

  await h.send('browsingContext.traverseHistory', { context: h.page.context, delta: -1 });
  await h.page.waitFor((url) => location.href !== url, [slowPage]);
  await openState();
  await sleep(800);
  const back = await state();
  ok('going back shows one open panel', back.open && back.hosts === 1, JSON.stringify(back));
} finally {
  await h.close();
  server.close();
}
