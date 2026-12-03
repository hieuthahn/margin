import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { chromium, chromePath, allSitesDir, repoDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { ext, ok, panelUrl } from '../harness.mjs';

const dir = await mkdtemp(`${tmpdir()}/margin-gatepanel-`);
process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
const answerFile = `${dir}/answer.json`;
await writeFile(`${dir}/claude`, `#!${process.execPath}
const { writeFileSync } = require('node:fs');
let buffer = '';
let asked = false;
const out = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
const finish = (answer) => {
  writeFileSync(${JSON.stringify(answerFile)}, JSON.stringify(answer ?? null));
  out({ type: 'result', is_error: false, result: answer ? 'Clicked after asking.' : 'Nobody answered.', session_id: 's1' });
};
const timer = setTimeout(() => finish(null), 20000);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines.filter(Boolean)) {
    const message = JSON.parse(line);
    if (message.type === 'user' && !asked) {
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
await writeFile(`${dir}/margin-host`, [
  '#!/bin/bash',
  `export PATH=${JSON.stringify(`${dirname(process.execPath)}:${process.env.PATH}`)}`,
  `export HOME=${JSON.stringify(dir)}`,
  `export MARGIN_CLAUDE_BIN=${JSON.stringify(`${dir}/claude`)}`,
  'export MARGIN_APPROVE_ALL=1',
  `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${repoDir}/native-host/host.mjs`)}`,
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
const card = await panel.waitForSelector('.message.tool-call', { timeout: 15000 }).catch(() => null);
const cardText = await card?.textContent() ?? '';
ok('a CLI action call shows the approval card with its exact input', cardText.includes('click') && cardText.includes('#buy'), cardText);
ok('the CLI waits for the person before the action runs', await readFile(answerFile, 'utf8').then(() => false, () => true));
await card?.$('[data-tool-answer="allow"]').then((button) => button?.click());
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') || document.querySelector('.message.error'), null, { timeout: 30000 }).catch(() => {});
const answer = JSON.parse(await readFile(answerFile, 'utf8').catch(() => 'null'));
ok('Allow on the card lets the CLI run that exact call', answer?.response?.response?.behavior === 'allow' && answer.response.response.updatedInput?.selector === '#buy', JSON.stringify(answer));
await context.close(); server.close();
