import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { chromium, chromePath, allSitesDir, repoDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { ext, ok, panelUrl } from '../harness.mjs';

const dir = await mkdtemp(`${tmpdir()}/margin-skew-`);
process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
await writeFile(`${dir}/claude`, `#!${process.execPath}
const { writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(`${dir}/claude-args.json`)}, JSON.stringify(process.argv.slice(2)));
let buffer = '';
let asked = false;
const out = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
const finish = (answer) => {
  writeFileSync(${JSON.stringify(`${dir}/claude-answer.json`)}, JSON.stringify(answer ?? null));
  out({ type: 'result', is_error: false, result: 'done', session_id: 's1' });
};
const timer = setTimeout(() => finish(null), 2500);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines.filter(Boolean)) {
    const message = JSON.parse(line);
    if (message.type === 'user' && !process.argv.includes('--permission-prompt-tool')) {
      clearTimeout(timer);
      finish(null);
    } else if (message.type === 'user' && !asked) {
      asked = true;
      out({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'mcp__docs__click', input: { selector: '#buy' }, tool_use_id: 'u1' } });
    } else if (message.type === 'control_response') {
      clearTimeout(timer);
      finish(message);
    }
  }
});
process.stdin.on('end', () => process.exit(0));
`);
await chmod(`${dir}/claude`, 0o755);
const browserTools = [{ name: 'docs', command: process.execPath, args: ['docs-mcp'], readTools: ['search'], actionTools: ['click'] }];
const read = (name) => (existsSync(`${dir}/${name}`) ? JSON.parse(readFileSync(`${dir}/${name}`, 'utf8')) : null);

const oldPanelTurn = () => new Promise((resolve) => {
  const host = spawn(process.execPath, [`${repoDir}/native-host/host.mjs`], {
    env: { ...process.env, HOME: dir, MARGIN_ACCOUNTS_HOME: dir, MARGIN_CLAUDE_BIN: `${dir}/claude`, MARGIN_APPROVE_ALL: '1' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const received = [];
  let pending = Buffer.alloc(0);
  host.stdout.on('data', (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32LE(0)) {
      received.push(JSON.parse(pending.subarray(4, 4 + pending.readUInt32LE(0)).toString('utf8')));
      pending = pending.subarray(4 + pending.readUInt32LE(0));
    }
  });
  const timer = setTimeout(() => host.kill('SIGKILL'), 15000);
  host.on('close', () => {
    clearTimeout(timer);
    resolve(received);
  });
  const body = Buffer.from(JSON.stringify({ type: 'run', chain: [{ provider: 'claude', model: 'haiku', effort: 'low' }], system: 'Test.', content: 'Buy it.', sessions: {}, transcript: [], allowActions: true, browserTools }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  host.stdin.write(Buffer.concat([header, body]));
});

const oldPanel = await oldPanelTurn();
const claudeArgs = read('claude-args.json') ?? [];
const disallowed = claudeArgs.slice(claudeArgs.indexOf('--disallowedTools') + 1).filter((arg) => arg.startsWith('mcp__'));
ok('a panel that cannot answer approvals is never asked to', !oldPanel.some((message) => message.type === 'confirm-tool'), JSON.stringify(oldPanel));
ok('a panel that cannot answer approvals gets no action tool', claudeArgs.includes('--disallowedTools') && disallowed.includes('mcp__docs__click') && !claudeArgs.includes('--permission-prompt-tool'), JSON.stringify(claudeArgs));
ok('the turn ends instead of waiting for an answer', oldPanel.some((message) => message.type === 'done'), JSON.stringify(oldPanel));

await writeFile(`${dir}/margin-host`, [
  '#!/bin/bash',
  `export PATH=${JSON.stringify(`${dirname(process.execPath)}:${process.env.PATH}`)}`,
  `export HOME=${JSON.stringify(dir)}`,
  `export MARGIN_CLAUDE_BIN=${JSON.stringify(`${dir}/claude`)}`,
  'export MARGIN_APPROVE_ALL=1',
  `tee -a ${JSON.stringify(`${dir}/host-input.bin`)} | ${JSON.stringify(process.execPath)} ${JSON.stringify(`${repoDir}/native-host/host.mjs`)}`,
  '',
].join('\n'));
await chmod(`${dir}/margin-host`, 0o755);
await mkdir(`${dir}/profile/NativeMessagingHosts`, { recursive: true });
await writeFile(`${dir}/profile/NativeMessagingHosts/dev.margin.host.json`, JSON.stringify({ name: 'dev.margin.host', description: 'Margin e2e', path: `${dir}/margin-host`, type: 'stdio', allowed_origins: [`chrome-extension://${ext}/`] }));

const server = await startMock(); const port = server.address().port;
const context = await chromium.launchPersistentContext(`${dir}/profile`, { executablePath: chromePath, headless: true, locale: 'vi-VN', viewport: { width: 760, height: 1000 }, args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
let [sw] = context.serviceWorkers(); sw ??= await context.waitForEvent('serviceworker');
await sw.evaluate((command) => chrome.storage.local.set({
  providerChain: [{ id: 'claude', enabled: true }, { id: 'chatgpt', enabled: false }],
  taskModels: { chat: { claude: { model: 'haiku', effort: 'low' } } },
  allowActions: true,
  browserTools: [{ id: 'docs', name: 'docs', label: 'Docs', command, args: ['docs-mcp'], readTools: ['search'], actionTools: ['click'], blockedTools: [], instructions: '', enabled: true }],
}), process.execPath);
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');
await panel.fill('#prompt', 'Click the buy button.');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.tool-call [data-tool-answer="deny"]', { timeout: 15000 }).then((button) => button.click()).catch(() => {});
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') || document.querySelector('.message.error'), null, { timeout: 30000 }).catch(() => {});
const input = await readFile(`${dir}/host-input.bin`).catch(() => Buffer.alloc(0));
const runs = [];
for (let at = 0; at + 4 <= input.length; at += 4 + input.readUInt32LE(at)) {
  const message = JSON.parse(input.subarray(at + 4, at + 4 + input.readUInt32LE(at)).toString('utf8'));
  if (message.type === 'run') {
    runs.push(message);
  }
}
const run = runs.at(-1);
ok('the panel never asks a host to pre-approve actions', run && run.allowActions !== true, JSON.stringify(run && { allowActions: run.allowActions, askActions: run.askActions }));
ok('the panel says it answers each action call', run?.askActions === true, JSON.stringify(run && { allowActions: run.allowActions, askActions: run.askActions }));
await context.close(); server.close();
