import { createServer } from 'node:http';
import { setup, ok } from '../harness.mjs';

const lines = (count, name) => Array.from({ length: count }, (_, i) => `const ${name}${i} = \`${i}\`; // <b>note</b>`);
const sent = lines(60, 'v');
const next = lines(40, 'w');
let ending = null;
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const provider = createServer((request, response) => {
  request.resume();
  request.on('end', async () => {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, cors).end();

      return;
    }
    response.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
    const emit = (content) => response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
    const backup = request.url.startsWith('/backup');
    emit('Here:\n\n```js\n');
    for (const line of backup ? next : sent) {
      emit(`${line}\n`);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    if (backup) {
      emit('```\n');
      response.end('data: [DONE]\n\n');
    } else {
      ending = (how) => (how === 'drop' ? response.destroy() : response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '```\n\nDone.' } }] })}\n\ndata: [DONE]\n\n`));
    }
  });
});
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${provider.address().port}`;
const { context, sw, page, panel, server } = await setup();
const providerEntry = (id) => ({ id, preset: 'deepseek', label: id, baseUrl: `${base}/${id}`, defaultModel: 'm-a', models: ['m-a'] });
const useProviders = (ids) => sw.evaluate((value) => chrome.storage.local.set(value), {
  providers: ids.map(providerEntry),
  providerChain: [...ids.map((id) => ({ id, enabled: true })), { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: Object.fromEntries(ids.map((id) => [id, 'k'])),
});
const ask = async (text) => {
  ending = null;
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};
const allDrawn = () => panel.waitForFunction((last) => [...document.querySelectorAll('.stream-tail pre code')].at(-1)?.textContent.includes(last), sent.at(-1), { timeout: 20000 });
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
const lastReply = () => panel.evaluate(() => {
  const reply = [...document.querySelectorAll('.message.assistant')].at(-1);
  const codes = reply.querySelectorAll('pre code');

  return {
    blocks: codes.length,
    code: codes[0]?.textContent,
    lines: reply.querySelector('.code-expand')?.dataset.lines,
    lastLineColored: [...codes[0]?.querySelectorAll('.hljs-keyword') ?? []].length,
    tail: reply.querySelector('.stream-tail')?.childNodes.length ?? 0,
    busy: reply.querySelector('[aria-busy]') !== null,
    bold: reply.querySelectorAll('pre b').length,
  };
});
const isWhole = (reply, expected) => reply.blocks === 1 && reply.code === `${expected.join('\n')}\n` && reply.lines === String(expected.length)
  && reply.lastLineColored === expected.length && reply.tail === 0 && !reply.busy && reply.bold === 0;
const brief = (reply) => JSON.stringify({ ...reply, code: reply.code?.length });

await useProviders(['main']);
await ask('Finish normally');
await allDrawn();
for (const theme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: theme });
  await page.screenshot({ path: `streamcode-mid-${theme}.png` });
}
ending('done');
await idle();
await panel.waitForSelector('.reply-actions');
const finished = await lastReply();
ok('a finished block is whole and colored', isWhole(finished, sent), brief(finished));
for (const theme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: theme });
  await page.screenshot({ path: `streamcode-end-${theme}.png` });
}

await ask('Stop midway');
await allDrawn();
await panel.click('#send');
await idle();
const stopped = await lastReply();
ok('Stop inside a block keeps every line, colored', isWhole(stopped, sent), brief(stopped));

await ask('Lose the connection');
await allDrawn();
ending('drop');
await idle();
const dropped = await lastReply();
ok('a dropped connection keeps every line, colored', isWhole(dropped, sent), brief(dropped));

await page.emulateMedia({ reducedMotion: 'reduce' });
await ask('Reduced motion');
await allDrawn();
const still = await panel.evaluate(() => document.querySelectorAll('.stream-fade').length);
ending('done');
await idle();
const reduced = await lastReply();
ok('reduced motion streams the block without fades', still === 0 && isWhole(reduced, sent), brief(reduced));
await page.emulateMedia({ reducedMotion: 'no-preference' });

await ask('Hide the tab midway');
await allDrawn();
await panel.evaluate(() => { window.requestAnimationFrame = () => 1; });
ending('done');
await idle();
const hidden = await lastReply();
ok('a tab that stops drawing midway still ends with the whole block', isWhole(hidden, sent), brief(hidden));
await context.close();

const second = await setup();
await second.sw.evaluate((value) => chrome.storage.local.set(value), {
  providers: ['main', 'backup'].map(providerEntry),
  providerChain: [{ id: 'main', enabled: true }, { id: 'backup', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { main: 'k', backup: 'k' },
});
await second.panel.fill('#prompt', 'Fall back midway');
await second.panel.press('#prompt', 'Enter');
await second.panel.waitForFunction((last) => document.querySelector('.stream-tail pre code')?.textContent.includes(last), sent.at(-1), { timeout: 20000 });
ending('drop');
await second.panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
const fallback = await second.panel.evaluate(() => ({ codes: [...document.querySelectorAll('.message.assistant pre code')].map((code) => code.textContent), notes: document.querySelectorAll('.is-fallback').length, tails: document.querySelectorAll('.stream-tail > *').length }));
ok('a fallback midway shows only the second provider\'s block', fallback.notes === 1 && fallback.tails === 0 && fallback.codes.join() === `${next.join('\n')}\n`, JSON.stringify({ ...fallback, codes: fallback.codes.map((code) => code.length) }));
await second.context.close();
second.server.close();
server.close();
provider.closeAllConnections();
provider.close();
