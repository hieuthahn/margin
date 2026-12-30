import { chmodSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, ok } from '../harness.mjs';
import { startHeldProvider } from '../mock-held-provider.mjs';
import { nativeHostProfile } from '../native-profile.mjs';

const home = mkdtempSync(join(tmpdir(), 'margin-old-host-'));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));
const claude = join(home, 'claude');
writeFileSync(claude, `#!${process.execPath}
const out = (message) => console.log(JSON.stringify(message));
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } });
  setInterval(() => {
    if (require('node:fs').existsSync(${JSON.stringify(join(home, 'finish'))}) && !input.includes('left')) {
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
renameSync(join(userDataDir, 'margin-host'), join(userDataDir, 'current-host'));
writeFileSync(join(userDataDir, 'margin-host'), `#!${process.execPath}
const host = require('node:child_process').spawn(${JSON.stringify(join(userDataDir, 'current-host'))}, { stdio: ['pipe', 'pipe', 'inherit'] });
process.stdin.pipe(host.stdin);
host.on('close', () => process.exit(0));
let pending = Buffer.alloc(0);
host.stdout.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32LE(0)) {
    const frame = pending.subarray(0, 4 + pending.readUInt32LE(0));
    pending = pending.subarray(frame.length);
    if (JSON.parse(frame.subarray(4)).type !== 'output') process.stdout.write(frame);
  }
});
`);
chmodSync(join(userDataDir, 'margin-host'), 0o755);
const provider = await startHeldProvider();
const env = await setup({
  userDataDir,
  storage: {
    barExpanded: true,
    devWaitMs: { notice: 1000, next: 2000 },
    providers: [{ id: 'b', preset: 'custom', label: 'B', baseUrl: provider.url, defaultModel: 'b', models: ['b'] }],
    providerKeys: { b: 'k' },
    providerChain: [{ id: 'claude', enabled: true }, { id: 'b', enabled: true }, { id: 'chatgpt', enabled: false }],
    cliModels: { fetchedAt: Date.now() },
  },
});
const { panel } = env;
const ask = async (text) => {
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
  await panel.waitForSelector('.wait-switch', { timeout: 15000 });
};
const answered = () => panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });

await ask('thinks');
ok('a host that does not report output leaves the button up while the CLI thinks', await panel.textContent('.wait-switch') === 'Chuyển sang B · b');
writeFileSync(join(home, 'finish'), '');
await answered();
ok('without a press its answer arrives as before', (await panel.textContent('#thread')).includes('Answer from the CLI.') && await panel.$('.wait-switch') === null && provider.asked.length === 0);
await panel.click('#new-chat');
await ask('is left');
await panel.click('.wait-switch');
await answered();
ok('a press still asks the next provider', (await panel.textContent('#thread')).includes('Answer from b.') && provider.asked.join() === 'b');

await env.context.close();
env.server.close();
provider.close();
