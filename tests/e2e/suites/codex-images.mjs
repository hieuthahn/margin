import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, ok } from '../harness.mjs';
import { startHeldProvider } from '../mock-held-provider.mjs';
import { nativeHostProfile } from '../native-profile.mjs';
import { fixturesDir } from '../paths.mjs';

const home = mkdtempSync(join(tmpdir(), 'margin-images-'));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));
const seen = join(home, 'seen');
const codex = join(home, 'codex');
writeFileSync(codex, `#!${process.execPath}
const fs = require('node:fs');
const out = (message) => console.log(JSON.stringify(message));
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    out({ id, result: method.startsWith('thread/') ? { thread: { id: 't' } } : {} });
    if (method !== 'turn/start') continue;
    fs.writeFileSync(${JSON.stringify(seen)}, String(params.input.filter((item) => item.type === 'localImage' && fs.existsSync(item.path)).length));
    if (params.input[0].text.includes('crashes')) process.exit(3);
    if (params.input[0].text.includes('answers')) {
      out({ method: 'item/agentMessage/delta', params: { itemId: 'i', delta: 'Answer from Codex.' } });
      out({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    }
  }
});
`);
chmodSync(codex, 0o755);
const path = process.env.PATH;
process.env.PATH = home;
const userDataDir = await nativeHostProfile({ home });
process.env.PATH = path;
const provider = await startHeldProvider();
const env = await setup({
  userDataDir,
  storage: {
    barExpanded: true,
    devWaitMs: { notice: 1000, next: 2000 },
    providers: [{ id: 'b', preset: 'custom', label: 'B', baseUrl: provider.url, defaultModel: 'b', models: ['b'] }],
    providerKeys: { b: 'k' },
    providerChain: [{ id: 'chatgpt', enabled: true }, { id: 'b', enabled: true }, { id: 'claude', enabled: false }],
    cliModels: { fetchedAt: Date.now() },
  },
});
const { page, panel } = env;
const workDir = join(home, 'Library/Application Support/Margin/sessions');
const images = () => (existsSync(workDir) ? readdirSync(workDir).filter((name) => name.startsWith('image-')) : []);
const until = async (check) => {
  for (let i = 0; i < 100 && !check(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  return check();
};
const send = async (text) => {
  await panel.evaluate(() => window.dispatchEvent(new Event('online')));
  await panel.click('#new-chat');
  rmSync(seen, { force: true });
  await panel.locator('#attach-input').setInputFiles(`${fixturesDir}/logo.png`);
  await panel.waitForSelector('#context-chips .context-remove');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
  await until(() => existsSync(seen));
};
const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
const gone = async (name) => {
  const read = existsSync(seen) && readFileSync(seen, 'utf8');
  const left = await until(() => images().length === 0) ? [] : images();
  ok(name, read === '1' && left.length === 0, `Codex read ${read}, left ${left.join()}`);
  left.forEach((file) => rmSync(join(workDir, file)));
};

await send('answers');
await idle();
await gone('no image stays after an answer');
await send('crashes');
await idle();
await gone('no image stays after Codex crashed');
await send('silent, then Stop');
await panel.click('#send');
await idle();
await gone('no image stays after Stop');
await send('silent, then switched');
await panel.click('.wait-switch', { timeout: 15000 });
await idle();
await gone('no image stays after switching to another provider');
await send('silent, then the panel closes');
await page.evaluate(() => document.getElementById('crest').remove());
await gone('no image stays after the panel closed');

await env.context.close();
env.server.close();
provider.close();
