import { createServer } from 'node:http';
import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { ok } from '../harness.mjs';

const hits = [];
const chatRequests = [];
let onNavChat = null;

const server = createServer((req, res) => {
  const port = req.socket.localPort;
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', async () => {
    const cookie = req.headers.cookie ?? '';
    if (req.url === '/top-nav') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Top Nav</title><article><h1>Top</h1></article><iframe id="sub" src="http://localhost:${port}/evil-frame"></iframe>`);
      return;
    }
    if (req.url === '/evil-frame') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Evil</title><a href="http://127.0.0.1:${port}/own.txt" download="own.txt">Own</a>`);
      return;
    }
    if (req.url === '/harmless') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>Harmless</title><p>Now same-origin with top.</p>');
      return;
    }
    if (req.url === '/redir-page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Redir</title><article><a href="http://127.0.0.1:${port}/redir.txt" download="redir.txt">Redirect</a></article>`);
      return;
    }
    if (req.url === '/redir.txt') {
      res.writeHead(302, { Location: `http://localhost:${port}/cors-target.txt` });
      res.end();
      return;
    }
    if (req.url === '/cors-target.txt') {
      hits.push({ url: req.url, cookie });
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
      res.end('REDIRECTED-CROSS-DATA');
      return;
    }
    if (req.url === '/own.txt') {
      hits.push({ url: req.url, cookie });
      if (cookie.includes('session=ownsecret')) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('OWN-NAV-SECRET');
      } else {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('forbidden');
      }
      return;
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      const json = JSON.parse(body || '{}');
      chatRequests.push(json);
      const hasToolResult = (json.messages ?? []).some((m) => m.role === 'tool');
      if (!hasToolResult && json.model === 'naviframe' && onNavChat) {
        const hook = onNavChat;
        onNavChat = null;
        await hook();
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' });
      const emit = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
      const targets = {
        naviframe: `http://127.0.0.1:${port}/own.txt`,
        intabredir: `http://127.0.0.1:${port}/redir.txt`,
      };
      if (!hasToolResult && json.tools?.some((tool) => tool.function.name === 'read_page_attachment')) {
        emit({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read_page_attachment', arguments: JSON.stringify({ url: targets[json.model] }) } }] } }] });
      } else {
        emit({ choices: [{ delta: { content: 'Done.' } }] });
      }
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true,
  locale: 'vi-VN',
  viewport: { width: 900, height: 900 },
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;

await context.addCookies([
  { name: 'session', value: 'ownsecret', url: `http://127.0.0.1:${port}` },
]);

await sw.evaluate((base) => chrome.storage.local.set({
  providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'naviframe', models: ['naviframe', 'intabredir'] }],
  providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { ds: 'k' },
  browserTools: [],
  barExpanded: true,
}), `http://127.0.0.1:${port}/v1`);

async function mountTab (url) {
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForTimeout(300);
  const tabId = await sw.evaluate(async (target) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === target)?.id;
  }, url);
  const panelPage = await context.newPage();
  await panelPage.goto(`chrome-extension://${extId}/panel.html?source=${tabId}`);
  await panelPage.waitForSelector('.preset');
  return { page, panel: panelPage };
}

async function ask (panel, model) {
  await sw.evaluate((name) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: name })) })), model);
  await panel.click('#new-chat');
  const before = chatRequests.length;
  await panel.fill('#prompt', `Read ${model}`);
  await panel.press('#prompt', 'Enter');
  await panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
  return JSON.stringify(chatRequests.slice(before).at(-1)?.messages.filter((m) => m.role === 'tool') ?? []);
}

// 1. Iframe navigates from cross-origin to top-frame origin between listAttachments and fetch
const navCase = await mountTab(`http://127.0.0.1:${port}/top-nav`);
onNavChat = async () => {
  await navCase.page.evaluate((target) => {
    document.getElementById('sub').src = target;
  }, `http://127.0.0.1:${port}/harmless`);
  await navCase.page.waitForFunction(() => {
    const frame = document.getElementById('sub');
    return frame?.contentDocument?.title === 'Harmless';
  }, null, { timeout: 10000 });
};
hits.length = 0;
const navResult = await ask(navCase.panel, 'naviframe');
ok('iframe navigating to target origin after listing link does not get cookie-bearing fetch', navResult.includes('read_page_attachment') && !navResult.includes('OWN-NAV-SECRET') && hits.length === 0, JSON.stringify({ navResult: navResult.slice(0, 200), hits }));
await navCase.panel.close();
await navCase.page.close();

// 2. In-tab same-origin fetch rejects cross-origin 302 redirect
const redirCase = await mountTab(`http://127.0.0.1:${port}/redir-page`);
hits.length = 0;
const redirResult = await ask(redirCase.panel, 'intabredir');
ok('in-tab fetch refuses redirect to another origin', redirResult.includes('read_page_attachment') && !redirResult.includes('REDIRECTED-CROSS-DATA') && hits.length === 0, JSON.stringify({ redirResult: redirResult.slice(0, 200), hits }));
await redirCase.panel.close();
await redirCase.page.close();

await context.close();
server.close();
