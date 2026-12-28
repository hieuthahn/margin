import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allSitesDir } from '../paths.mjs';
import { ok } from '../harness.mjs';
import { answered, openBrowser, send, startServer } from '../slow-frame-fixture.mjs';

const mock = await startServer();
const { state, base, other } = mock;
const PROMPT_MS = 4500;
const browser = await openBrowser(mock);

/**
 * Ask a follow-up in a prepared chat and report how long the request took and what the model got.
 * @param {object} chat
 * @param {string} [wanted]
 * @param {{ beforeCall?: Function, timeout?: number }} [options]
 * @returns {Promise<{ done: boolean, wait: number, offered: boolean, result: string }>}
 */
async function followUp ({ panel }, wanted = '', { beforeCall = null, timeout = 16000 } = {}) {
  Object.assign(state, { wanted, beforeCall });
  const from = state.chats.length;
  const sentAt = await send(panel, 'follow-up');
  const done = await answered(panel, 2, timeout);
  const chats = state.chats.slice(from);

  return { done, wait: (chats[0]?.at ?? Infinity) - sentAt, offered: Boolean(chats[0]?.offered), result: chats.at(-1)?.results.join() ?? '' };
}
const show = (value) => JSON.stringify(value).slice(0, 300);
const close = async ({ page, panel }) => {
  await panel.close();
  await page.close();
};

let chat = await browser.openChat('/top', '/ready');
let turn = await followUp(chat, `${base}/frame.txt`);
ok('a file of a ready frame is read', turn.offered && turn.result.includes('CONTENT OF /frame.txt'), show(turn));
await close(chat);

chat = await browser.openChat('/plain', '/plain');
turn = await followUp(chat);
ok('a page and frames that list nothing still offer no attachment tool', turn.done && !turn.offered, show(turn));
await close(chat);

state.frameMs = 8000;
chat = await browser.openChat('/top', '/slow');
turn = await followUp(chat, `${base}/top.txt`);
ok('a loading frame does not hold the question', turn.wait < PROMPT_MS, show(turn));
ok('the files of the page stay readable while a frame loads', turn.offered && turn.result.includes('CONTENT OF /top.txt'), show(turn));
await close(chat);

state.frameMs = 7000;
chat = await browser.openChat('/plain', '/slow');
turn = await followUp(chat, `${base}/late.txt`);
ok('a file the frame lists only once it has loaded is read in the same turn', turn.wait < PROMPT_MS && turn.result.includes('CONTENT OF /late.txt'), show(turn));
await close(chat);

chat = await browser.openChat('/top', `${other}/headless`);
turn = await followUp(chat, `${other}/late.txt`);
ok('a file of another site\'s frame that had not even answered is read in the same turn', turn.wait < PROMPT_MS && turn.result.includes('CONTENT OF /late.txt'), show(turn));
await close(chat);

chat = await browser.openChat('/top', '/never');
turn = await followUp(chat, `${base}/unlisted.txt`);
ok('a frame that never finishes does not hold the question', turn.wait < PROMPT_MS, show(turn));
ok('an address no frame lists is refused and never fetched', turn.result.includes('not in the page') && state.hits.length === 0, show([turn, state.hits]));
await close(chat);

chat = await browser.openChat('/top', `${other}/never`);
let askedAt = 0;
turn = await followUp(chat, `${base}/unlisted.txt`, { beforeCall: () => { askedAt = Date.now(); } });
ok('a loading frame of another site costs a refused address nothing', turn.result.includes('not in the page') && state.chats.at(-1).at - askedAt < 1500, show([turn, state.chats.at(-1).at - askedAt]));
await close(chat);

chat = await browser.openChat('/top', '/never', { sandbox: 'allow-scripts' });
turn = await followUp(chat, `${base}/early.txt`);
ok('a sandboxed loading frame neither holds the question nor gets its file fetched', turn.wait < PROMPT_MS && turn.result.includes('sandboxed') && state.hits.length === 0, show([turn, state.hits]));
await close(chat);

chat = await browser.openChat('/top', `${other}/busy`);
turn = await followUp(chat, `${base}/top.txt`);
ok('a frame whose scripts never yield does not hold the question', turn.wait < PROMPT_MS && turn.result.includes('CONTENT OF /top.txt'), show(turn));
await close(chat);

chat = await browser.openChat('/top', '/never');
turn = await followUp(chat, `${base}/late.txt`, { beforeCall: () => { setTimeout(() => chat.page.evaluate(() => document.getElementById('slow').remove()), 500); } });
ok('a frame removed while a call waits for it ends the wait', turn.done && turn.result.includes('not in the page') && state.hits.length === 0, show(turn));
await close(chat);

chat = await browser.openChat('/top', '/never');
turn = await followUp(chat, `${base}/frame.txt`, { beforeCall: () => { setTimeout(() => chat.page.goto(`${base}/ready`), 500); } });
ok('a tab that navigates while a call waits gets nothing fetched', turn.done && /not in the page|page changed/.test(turn.result) && state.hits.length === 0, show([turn, state.hits]));
await close(chat);

chat = await browser.openChat('/top', '/never');
turn = await followUp(chat, `${base}/late.txt`, { beforeCall: () => { setTimeout(() => chat.page.close(), 500); } });
ok('a tab that closes while a call waits ends the wait', turn.done && state.hits.length === 0, show(turn));
await chat.panel.close();

/**
 * Press Stop and report how long the turn took to end, and what it still sent.
 * @param {object} panel
 * @returns {Promise<{ stopped: number, sent: number }>}
 */
async function stop (panel) {
  const before = state.chats.length;
  const stoppedAt = Date.now();
  await panel.click('#send');
  const ended = await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 5000 }).then(() => Date.now(), () => Infinity);
  await panel.waitForTimeout(500);

  return { stopped: ended - stoppedAt, sent: state.chats.length - before };
}

chat = await browser.openChat('/top', '/never');
const called = Promise.withResolvers();
Object.assign(state, { wanted: `${base}/late.txt`, beforeCall: called.resolve });
await send(chat.panel, 'follow-up');
await Promise.race([called.promise, chat.panel.waitForTimeout(6000)]);
await chat.panel.waitForTimeout(700);
let end = await stop(chat.panel);
ok('Stop while a call waits for a frame ends the turn at once', end.stopped < 1000 && end.sent === 0, show(end));
await close(chat);

chat = await browser.openChat('/top', '/busy');
const runsBefore = browser.claude.runs().length;
await send(chat.panel, 'follow-up');
await chat.panel.waitForTimeout(700);
end = await stop(chat.panel);
ok('Stop while the whole page is frozen ends the turn at once and starts no provider', end.stopped < 1000 && end.sent === 0 && browser.claude.runs().length === runsBefore, show([end, browser.claude.runs().length - runsBefore]));
await chat.panel.waitForTimeout(8000);
ok('no provider starts once the frozen page wakes', browser.claude.runs().length === runsBefore, show(browser.claude.runs().length - runsBefore));
await close(chat);

chat = await browser.openChat('/top', '/never', { cliAnswers: true });
const cliSentAt = await send(chat.panel, 'follow-up');
const cliDone = await answered(chat.panel, 2, 10000);
ok('a CLI turn starts without waiting for a frame', cliDone && browser.claude.runs().at(-1) - cliSentAt < PROMPT_MS, show([cliDone, browser.claude.runs().at(-1) - cliSentAt]));
await close(chat);
await browser.context.close();

const limited = mkdtempSync(join(tmpdir(), 'margin-limited-'));
process.once('exit', () => rmSync(limited, { recursive: true, force: true }));
cpSync(allSitesDir, limited, { recursive: true });
const manifest = JSON.parse(readFileSync(join(limited, 'manifest.json'), 'utf8'));
writeFileSync(join(limited, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions: ['http://127.0.0.1/*'] }));
const guarded = await openBrowser(mock, limited);
chat = await guarded.openChat('/top', `${other}/never`);
turn = await followUp(chat, `${base}/top.txt`);
ok('a loading frame Margin may not read does not hold the question', turn.wait < PROMPT_MS && turn.result.includes('CONTENT OF /top.txt'), show(turn));
await guarded.context.close();
mock.close();
