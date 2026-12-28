import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, chromePath, allSitesDir } from './paths.mjs';
import { ext } from './harness.mjs';
import { nativeHostProfile } from './native-profile.mjs';

const HTML = { 'Content-Type': 'text/html; charset=utf-8' };
const OPENING = `<!doctype html><title>Frame</title><p>${'ad '.repeat(1000)}</p>`;

/**
 * Serve a page, iframes that load slowly or never, their files, and a chat model that calls read_page_attachment.
 * `state.wanted` is the URL the model asks for, and `state.beforeCall` runs before it does.
 * @returns {Promise<object>}
 */
export async function startServer () {
  const state = { wanted: '', beforeCall: null, chats: [], hits: [], frameMs: 0 };
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      if (pathname.endsWith('.txt')) {
        state.hits.push(req.url);
        if (pathname === '/hang.txt') {
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(`CONTENT OF ${pathname}`);
      } else if (pathname === '/top') {
        res.writeHead(200, HTML);
        res.end('<!doctype html><title>Top</title><article><h1>Top</h1><p>Some words about the product.</p><a href="/top.txt">Top file</a></article>');
      } else if (pathname === '/percent') {
        res.writeHead(200, HTML);
        res.end('<!doctype html><title>Percent</title><p>Words.</p><a href="/giam-50%.txt">Price list</a>');
      } else if (pathname === '/gallery') {
        res.writeHead(200, HTML);
        res.end(`<!doctype html><title>Gallery</title><p>Words.</p><img width="100" height="100" src="http://localhost:${server.address().port}/photo.png">`);
      } else if (pathname === '/deferred') {
        res.writeHead(200, HTML);
        res.end(`${OPENING}<div id="slot"></div><script defer src="/render.js"></script>`);
      } else if (pathname === '/render.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        setTimeout(() => res.end('document.getElementById("slot").innerHTML = "<a href=/late.txt>Late file</a>";'), state.frameMs);
      } else if (pathname === '/linked') {
        res.writeHead(200, HTML);
        res.end(`<!doctype html><title>Linked</title><p>Words.</p><a href="http://localhost:${server.address().port}/late.txt">Late file</a>`);
      } else if (pathname === '/plain') {
        res.writeHead(200, HTML);
        res.end('<!doctype html><title>Plain</title><article><h1>Plain</h1><p>Words alone.</p></article>');
      } else if (pathname === '/headless') {
        setTimeout(() => {
          res.writeHead(200, HTML);
          res.end(`${OPENING}<a href="/late.txt">Late file</a>`);
        }, state.frameMs);
      } else if (pathname === '/ready') {
        res.writeHead(200, HTML);
        res.end(`${OPENING}<a href="/frame.txt">Frame file</a>`);
      } else if (pathname === '/slow' || pathname === '/never') {
        res.writeHead(200, HTML);
        res.write(`${OPENING}<a href="/early.txt">Early file</a><a href="/hang.txt">Hanging file</a>`);
        if (pathname === '/slow') {
          setTimeout(() => res.end('<a href="/late.txt">Late file</a>'), state.frameMs);
        }
      } else if (pathname === '/busy') {
        res.writeHead(200, HTML);
        res.end(`${OPENING}<script>setTimeout(() => { const end = Date.now() + 8000; while (Date.now() < end); }, 100)</script>`);
      } else if (pathname === '/v1/chat/completions' && req.method === 'POST') {
        const json = JSON.parse(body);
        const last = json.messages.findLastIndex((message) => message.role === 'user');
        const results = json.messages.slice(last).filter((message) => message.role === 'tool').map((message) => message.content);
        state.chats.push({ at: Date.now(), offered: (json.tools ?? []).some((tool) => tool.function.name === 'read_page_attachment'), results });
        const calls = state.wanted && json.tools?.length && results.length === 0;
        if (calls) {
          await state.beforeCall?.();
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' });
        const delta = calls ? { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'read_page_attachment', arguments: JSON.stringify({ url: state.wanted }) } }] } : { content: 'Done.' };
        res.end(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`);
      } else {
        res.writeHead(req.method === 'OPTIONS' ? 204 : 404, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' });
        res.end();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();

  return { state, base: `http://127.0.0.1:${port}`, other: `http://localhost:${port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/**
 * Write a stand-in for Claude Code that logs when it starts, and fails while `fails` is set so the turn falls back.
 * @returns {Promise<{ profile: string, setFails: (fails: boolean) => void, runs: () => Array<number> }>}
 */
async function fakeClaude () {
  const home = mkdtempSync(join(tmpdir(), 'margin-slow-frame-'));
  process.once('exit', () => rmSync(home, { recursive: true, force: true }));
  const [log, flag, command] = ['runs', 'fails', 'claude'].map((name) => join(home, name));
  writeFileSync(command, `#!${process.execPath}
const { appendFileSync, existsSync } = require('node:fs');
appendFileSync(${JSON.stringify(log)}, Date.now() + '\\n');
if (existsSync(${JSON.stringify(flag)})) process.exit(1);
process.stdin.resume();
const out = (message) => console.log(JSON.stringify(message));
out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'From the CLI.' } } });
out({ type: 'result', is_error: false, result: 'From the CLI.', session_id: 's1' });
process.exit(0);
`);
  chmodSync(command, 0o755);
  const path = process.env.PATH;
  process.env.PATH = home;
  const profile = await nativeHostProfile({ home });
  process.env.PATH = path;

  return {
    profile,
    setFails: (fails) => (fails ? writeFileSync(flag, '') : rmSync(flag, { force: true })),
    runs: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(Number) : []),
  };
}

/**
 * Open the browser with Claude Code first and one HTTP provider behind it, since only a CLI asks a follow-up without reading the page again.
 * @param {object} mock
 * @param {string} [extPath]
 * @returns {Promise<object>}
 */
export async function openBrowser (mock, extPath = allSitesDir) {
  const claude = await fakeClaude();
  const context = await chromium.launchPersistentContext(claude.profile, { executablePath: chromePath, headless: true, locale: 'vi-VN', args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`] });
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await sw.evaluate((stored) => chrome.storage.local.set(stored), {
    providers: [{ id: 'ds', preset: 'deepseek', label: 'DS', baseUrl: `${mock.base}/v1`, defaultModel: 'm-a', models: ['m-a'] }],
    providerChain: [{ id: 'claude', enabled: true }, { id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }],
    providerKeys: { ds: 'k' }, browserTools: [], cliModels: { fetchedAt: Date.now() }, barExpanded: true,
  });

  /**
   * Open a page with a panel whose CLI answered one question, add the iframe under test, and let the CLI fail from then on.
   * @param {string} path
   * @param {string} [frame]
   * @param {{ sandbox?: string, isLazy?: boolean, cliAnswers?: boolean }} [options]
   * @returns {Promise<{ page: object, panel: object }>}
   */
  const openChat = async (path, frame = '', { sandbox, isLazy = false, cliAnswers = false } = {}) => {
    const page = await context.newPage();
    const url = `${mock.base}${path}?${Math.random()}`;
    await page.goto(url);
    const tabId = await sw.evaluate(async (target) => (await chrome.tabs.query({})).find((tab) => tab.url === target).id, url);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${ext}/panel.html?source=${tabId}`);
    await panel.waitForSelector('.preset');
    mock.state.wanted = '';
    mock.state.beforeCall = null;
    claude.setFails(false);
    await send(panel, 'first question');
    await answered(panel, 1);
    claude.setFails(!cliAnswers);
    if (frame) {
      await page.evaluate(([src, rules, isLazy]) => {
        const element = document.createElement('iframe');
        element.id = 'slow';
        if (rules) {
          element.setAttribute('sandbox', rules);
        }
        if (isLazy) {
          Object.assign(element, { loading: 'lazy' });
          element.style.cssText = 'position:absolute;top:20000px';
        }
        element.src = src;
        document.body.append(element);
      }, [frame, sandbox, isLazy]);
      await page.waitForTimeout(400);
    }
    mock.state.hits.length = 0;
    await countReads(panel);

    return { page, panel };
  };

  return { context, sw, claude, openChat };
}

/**
 * Count the scripts a panel runs in its page as `window.pageReads`.
 * @param {object} panel
 * @returns {Promise<void>}
 */
function countReads (panel) {
  return panel.evaluate(() => {
    const run = chrome.scripting.executeScript.bind(chrome.scripting);
    window.pageReads = 0;
    chrome.scripting.executeScript = (injection) => {
      window.pageReads += 1;

      return run(injection);
    };
  });
}

/**
 * Send a question and return when it left.
 * @param {object} panel
 * @param {string} text
 * @returns {Promise<number>}
 */
export async function send (panel, text) {
  await panel.fill('#prompt', text);
  const sentAt = Date.now();
  await panel.press('#prompt', 'Enter');

  return sentAt;
}

/**
 * Wait until the thread holds this many finished replies.
 * @param {object} panel
 * @param {number} count
 * @param {number} [timeout]
 * @returns {Promise<boolean>} false when the time runs out
 */
export function answered (panel, count, timeout = 20000) {
  return panel.waitForFunction((wanted) => document.querySelectorAll('.message.assistant .reply-actions').length >= wanted && !document.body.classList.contains('busy'), count, { timeout }).then(() => true, () => false);
}
