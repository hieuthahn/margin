import http from 'node:http';
import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const held = () => sw.evaluate(async () => (await navigator.locks.query()).held.map((lock) => lock.name).filter((name) => name.startsWith('margin:claim:')));

let arrived;
const requested = new Promise((resolve) => { arrived = resolve; });
const stall = http.createServer((req, res) => {
  res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'text/event-stream' });
  if (req.method === 'POST') {
    req.resume();
    arrived();
    return;
  }
  res.end();
});
await new Promise((resolve) => stall.listen(0, '127.0.0.1', resolve));
await sw.evaluate(async (base) => {
  const { providers } = await chrome.storage.local.get('providers');
  await chrome.storage.local.set({ providers: providers.map((provider) => ({ ...provider, baseUrl: base })) });
}, `http://127.0.0.1:${stall.address().port}/v1`);

await panel.fill('#prompt', 'Question that never starts');
await panel.press('#prompt', 'Enter');
await requested;
await panel.waitForFunction(() => document.body.classList.contains('busy'));
ok('the panel holds the lock of the conversation while it waits for the first token', (await held()).length === 1, JSON.stringify(await held()));

await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.click('#send');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel.waitForTimeout(400);
ok('Stop before the first token releases the lock of a deleted conversation', (await held()).length === 0, JSON.stringify(await held()));
const stored = await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
ok('Stop before the first token does not bring the deleted conversation back', stored.length === 0, JSON.stringify(stored.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
stall.close();
