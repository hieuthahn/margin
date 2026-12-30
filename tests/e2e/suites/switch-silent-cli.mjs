import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, ok } from '../harness.mjs';
import { startHeldProvider } from '../mock-held-provider.mjs';
import { nativeHostProfile } from '../native-profile.mjs';

const home = mkdtempSync(join(tmpdir(), 'margin-switch-'));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));
const claude = join(home, 'claude');
writeFileSync(claude, `#!${process.execPath}
const fs = require('node:fs');
const out = (message) => console.log(JSON.stringify(message));
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(join(home, 'pid'))}, String(process.pid));
  if (input.includes('thinks long')) {
    out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } });
  }
  if (input.includes('fails')) {
    if (input.includes('after a tool')) {
      out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'look', input: {} }] } });
    }
    out({ type: 'result', is_error: true, result: 'broken', session_id: 's' });
    process.exit(1);
  }
  setInterval(() => {
    if (fs.existsSync(${JSON.stringify(join(home, 'finish'))})) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Answer from the CLI.' } } });
      out({ type: 'result', is_error: false, result: 'x', session_id: 's' });
      process.exit(0);
    }
  }, 50);
});
`);
chmodSync(claude, 0o755);
const path = process.env.PATH;
process.env.PATH = home;
const userDataDir = await nativeHostProfile({ home });
process.env.PATH = path;
const provider = await startHeldProvider();
const env = await setup({
  userDataDir,
  storage: {
    barExpanded: true,
    devWaitMs: { notice: 1000, next: 4000 },
    providers: [{ id: 'b', preset: 'custom', label: 'B', baseUrl: provider.url, defaultModel: 'b', models: ['b'] }],
    providerKeys: { b: 'k' },
    providerChain: [{ id: 'claude', enabled: true }, { id: 'b', enabled: true }, { id: 'chatgpt', enabled: false }],
    cliModels: { fetchedAt: Date.now() },
  },
});
const { panel } = env;
const send = async (text) => {
  rmSync(join(home, 'pid'), { force: true });
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};
const started = async () => {
  for (let i = 0; i < 200 && !existsSync(join(home, 'pid')); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  return Number(readFileSync(join(home, 'pid'), 'utf8'));
};
const idle = () => panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
const runs = (pid) => {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

await send('thinks long');
await started();
await panel.waitForFunction(() => /đã chờ [6-9] giây/.test(document.querySelector('.reply-pending .activity')?.textContent ?? ''), null, { timeout: 15000 });
ok('a CLI model that says it is thinking gets no button', await panel.$('.wait-switch') === null);
writeFileSync(join(home, 'finish'), '');
await idle();
ok('and its answer arrives', (await panel.textContent('#thread')).includes('Answer from the CLI.') && provider.asked.length === 0);
rmSync(join(home, 'finish'));

await panel.click('#new-chat');
await send('stays silent');
const pid = await started();
await panel.click('.wait-switch', { timeout: 15000 });
await idle();
ok('leaving a silent CLI asks the next provider', (await panel.textContent('#thread')).includes('Answer from b.') && provider.asked.join() === 'b', provider.asked.join());
for (let i = 0; i < 60 && runs(pid); i += 1) {
  await new Promise((resolve) => setTimeout(resolve, 50));
}
ok('and ends its process', !runs(pid), String(pid));
rmSync(join(home, 'pid'));
await panel.click('#new-chat');
await send('next message');
await idle();
ok('the next message does not wait for that CLI again', provider.asked.join() === 'b,b' && !existsSync(join(home, 'pid')), provider.asked.join());

const answered = (text) => panel.waitForFunction((wanted) => [...document.querySelectorAll('.message.assistant')].at(-1)?.textContent.includes(wanted) && !document.body.classList.contains('busy'), text, { timeout: 20000 });
const held = (model) => { provider.plan[model] = 'hold'; return provider.held(model); };
const release = async (request) => { request.write({ content: 'Answer from b.' }); request.end(); await answered('Answer from b.'); delete provider.plan.b; };
const lastOf = (request) => JSON.stringify(request.json.messages.at(-1).content);
const openSession = async () => {
  await panel.evaluate(() => window.dispatchEvent(new Event('online')));
  await panel.click('#new-chat');
  writeFileSync(join(home, 'finish'), '');
  await send('open a session');
  await answered('Answer from the CLI.');
  rmSync(join(home, 'finish'));
};
const PAGE_TEXT = 'Đoạn nội dung số 5 rất dài về sản phẩm.';

await openSession();
await send('follow-up, silent');
await started();
let next = held('b');
await panel.click('.wait-switch', { timeout: 15000 });
let request = await next;
ok('after leaving a CLI that held the page, the next provider gets the page text', lastOf(request).includes(PAGE_TEXT) && lastOf(request).includes('follow-up, silent'), lastOf(request).slice(0, 200));
await release(request);
next = held('b');
await send('second follow-up');
request = await next;
ok('so does the message after it, which passes over that CLI', lastOf(request).includes(PAGE_TEXT), lastOf(request).slice(0, 200));
await release(request);

await openSession();
await send('follow-up, then the page changes');
await started();
await env.page.evaluate(() => history.pushState({}, '', '/page?other'));
await panel.waitForFunction(() => /đã chờ [6-9] giây/.test(document.querySelector('.reply-pending .activity')?.textContent ?? ''), null, { timeout: 15000 });
ok('no button when the page the question was about is gone', await panel.$('.wait-switch') === null);
await panel.click('#send');
await panel.waitForFunction(() => !document.body.classList.contains('busy'));

await openSession();
await panel.evaluate(() => {
  const get = chrome.storage.local.get.bind(chrome.storage.local);
  const gate = new Promise((resolve) => { window.releaseReads = resolve; });
  chrome.storage.local.get = async (keys) => {
    if (Array.isArray(keys) && keys.includes('providerChain') && document.querySelector('.reply-pending .activity')?.textContent.startsWith('Claude')) {
      window.isReadHeld = true;
      await gate;
    }

    return get(keys);
  };
});
await send('stopped before it starts');
const wasHeld = await panel.waitForFunction(() => window.isReadHeld, null, { timeout: 5000 }).then(() => true, () => false);
await panel.click('#send');
await panel.evaluate(() => window.releaseReads());
const isFree = await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 5000 }).then(() => true, () => false);
await panel.waitForTimeout(500);
ok('Stop while the settings are read before the CLI starts frees the panel and starts no CLI', wasHeld && isFree && !existsSync(join(home, 'pid')), `${wasHeld} ${isFree} ${existsSync(join(home, 'pid'))}`);

await env.sw.evaluate(() => chrome.storage.local.get(['providers', 'providerKeys', 'providerChain']).then(({ providers, providerKeys, providerChain }) => chrome.storage.local.set({ providers: [...providers, { ...providers[0], id: 'c', label: 'C', defaultModel: 'c', models: ['c'] }], providerKeys: { ...providerKeys, c: 'k' }, providerChain: [...providerChain, { id: 'c', enabled: true }] })));
await panel.click('#new-chat');
next = held('b');
await send('fails after a tool');
request = await next;
await panel.waitForFunction(() => /đã chờ [6-9] giây/.test(document.querySelector('.reply-pending .activity')?.textContent ?? ''), null, { timeout: 15000 });
ok('no button after a CLI that may have run a tool fell back to a silent provider', await panel.$('.wait-switch') === null);
await release(request);

await env.context.close();
env.server.close();
provider.close();
