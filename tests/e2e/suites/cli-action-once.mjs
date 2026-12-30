import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, ok } from '../harness.mjs';
import { startHeldProvider } from '../mock-held-provider.mjs';
import { nativeHostProfile } from '../native-profile.mjs';

const home = mkdtempSync(join(tmpdir(), 'margin-action-'));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));
const log = join(home, 'log');
const claude = join(home, 'claude');
writeFileSync(claude, `#!${process.execPath}
const fs = require('node:fs');
const log = (line) => fs.appendFileSync(${JSON.stringify(log)}, line + '\\n');
const out = (message) => console.log(JSON.stringify(message));
const account = process.env.CLAUDE_CONFIG_DIR ? 'b' : 'a';
const fail = (result) => { out({ type: 'result', is_error: true, result, session_id: 's' }); process.exit(1); };
let buffer = '';
let question = '';
log('start ' + account);
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines.filter(Boolean)) {
    const message = JSON.parse(line);
    if (message.type === 'user') {
      question = line;
      if (question.includes('only reads')) { fail('broken'); }
      out({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'mcp__box__write', input: { text: 'hi' } } });
    } else if (message.type === 'control_response') {
      log(message.response.response.behavior + ' ' + account);
      fail(question.includes('limit') ? "You've hit your weekly limit" : 'broken');
    }
  }
});
`);
chmodSync(claude, 0o755);
mkdirSync(join(home, '.claude-b'));
for (const [path, emailAddress] of [['.claude.json', 'a@x'], ['.claude-b/.claude.json', 'b@x']]) {
  writeFileSync(join(home, path), JSON.stringify({ oauthAccount: { emailAddress } }));
}
const path = process.env.PATH;
process.env.PATH = home;
const userDataDir = await nativeHostProfile({ home });
process.env.PATH = path;
const provider = await startHeldProvider();
const { context, panel, server } = await setup({
  userDataDir,
  storage: {
    barExpanded: true,
    allowActions: true,
    browserTools: [{ id: 'x', name: 'box', label: 'Box', command: '/bin/cat', args: [], readTools: ['look'], actionTools: ['write'], blockedTools: [], instructions: '', enabled: true }],
    providers: [{ id: 'b', preset: 'custom', label: 'B', baseUrl: provider.url, defaultModel: 'b', models: ['b'] }],
    providerKeys: { b: 'k' },
    providerChain: [{ id: 'claude', enabled: true }, { id: 'b', enabled: true }, { id: 'chatgpt', enabled: false }],
    cliModels: { fetchedAt: Date.now() },
  },
});

/**
 * Ask one question, answer its card, and report how the turn ended.
 * @param {string} text
 * @param {'allow' | 'deny'} [choice]
 * @returns {Promise<{ log: string, asked: string, cards: number, error: string, thread: string }>}
 */
async function ask (text, choice) {
  await panel.click('#new-chat');
  await panel.waitForFunction(() => !document.querySelector('#thread .message'));
  rmSync(log, { force: true });
  appendFileSync(log, '');
  provider.asked.length = 0;
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
  if (choice) {
    await panel.click(`[data-tool-answer="${choice}"]`, { timeout: 15000 });
  }
  await panel.waitForFunction(() => !document.body.classList.contains('busy') && document.querySelector('.message.error, .message.assistant .reply-actions'), null, { timeout: 30000 });

  return {
    log: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').join() : '',
    asked: provider.asked.join(),
    cards: await panel.locator('[data-tool-answer]').count(),
    error: await panel.locator('.message.error').allTextContents().then((texts) => texts.join()),
    thread: await panel.textContent('#thread'),
  };
}

let turn = await ask('the action runs, then the CLI breaks', 'allow');
ok('a CLI that fails after an allowed action ends the turn with its error, and no other provider is asked', turn.log === 'start a,allow a' && turn.asked === '' && turn.cards === 0 && turn.error.includes('broken'), JSON.stringify(turn));
turn = await ask('the action runs, then the account is at its limit', 'allow');
ok('an account at its limit after an allowed action ends the turn, and the other account runs no action', !turn.log.includes('allow b') && turn.asked === '' && turn.cards === 0 && turn.error.includes('hết limit sau khi một thao tác đã chạy'), JSON.stringify(turn));
turn = await ask('the user declines, then the CLI breaks', 'deny');
ok('a CLI that fails after a declined action lets the next provider answer', turn.log === 'start a,deny a' && turn.asked === 'b' && turn.thread.includes('Answer from b.'), JSON.stringify(turn));
turn = await ask('only reads, then the CLI breaks');
ok('so does one that fails without an action', turn.asked === 'b' && turn.error === '', JSON.stringify(turn));

await context.close();
server.close();
provider.close();
