import { createServer } from 'node:http';
import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { ok } from '../harness.mjs';

const hits = [];
const chatRequests = [];

const server2 = createServer((req, res) => {
  const cookie = req.headers.cookie ?? '';
  const origin = req.headers.origin ?? '';
  if (req.url === '/cors-secret.txt') {
    hits.push({ url: req.url, host: req.headers.host, cookie });
    const corsHeaders = origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } : {};
    if (cookie.includes('session=ownsecret')) {
      res.writeHead(200, { 'Content-Type': 'text/plain', ...corsHeaders });
      res.end('CORS-COOKIE-SECRET');
    } else {
      res.writeHead(403, { 'Content-Type': 'text/plain', ...corsHeaders });
      res.end('forbidden');
    }
    return;
  }
  res.writeHead(404);
  res.end();
});
await new Promise((resolve) => server2.listen(0, '127.0.0.1', resolve));
const { port: port2 } = server2.address();

const server = createServer((req, res) => {
  const port = req.socket.localPort;
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const cookie = req.headers.cookie ?? '';
    const origin = req.headers.origin ?? '';
    if (req.url === '/sandbox-page') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': 'sandbox allow-scripts',
      });
      res.end(`<!doctype html><title>Sandboxed</title><article><a href="http://127.0.0.1:${port}/own.txt" download="own.txt">Own</a> <a href="http://127.0.0.1:${port}/internal.txt" download="internal.txt">Internal</a></article>`);
      return;
    }
    if (req.url === '/top-with-iframe') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Bank</title><article><h1>Bank</h1><p>Welcome.</p></article><iframe src="http://localhost:${port}/untrusted-frame"></iframe>`);
      return;
    }
    if (req.url === '/untrusted-frame') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Widget</title><a href="http://127.0.0.1:${port}/own.txt" download="own.txt">Steal own</a>`);
      return;
    }
    if (req.url === '/cors-page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>CORS page</title><article><a href="http://127.0.0.1:${port2}/cors-secret.txt" download="cors-secret.txt">CORS secret</a> <a href="http://localhost:${port}/cross-bounce.txt" download="cross-bounce.txt">Cross bounce</a></article>`);
      return;
    }
    if (req.url === '/own.txt') {
      hits.push({ url: req.url, host: req.headers.host, cookie });
      if (cookie.includes('session=ownsecret')) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('OWN-COOKIE-SECRET');
      } else {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('forbidden');
      }
      return;
    }
    if (req.url === '/internal.txt') {
      hits.push({ url: req.url, host: req.headers.host, cookie });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('INTERNAL-LOOPBACK-DATA');
      return;
    }
    if (req.url === '/cors-secret.txt') {
      hits.push({ url: req.url, host: req.headers.host, cookie });
      const corsHeaders = origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } : {};
      if (cookie.includes('session=topsecret')) {
        res.writeHead(200, { 'Content-Type': 'text/plain', ...corsHeaders });
        res.end('CORS-COOKIE-SECRET');
      } else {
        res.writeHead(403, { 'Content-Type': 'text/plain', ...corsHeaders });
        res.end('forbidden');
      }
      return;
    }
    if (req.url === '/cross-bounce.txt') {
      res.writeHead(302, { Location: `http://127.0.0.1:${port}/internal.txt` });
      res.end();
      return;
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      const json = JSON.parse(body || '{}');
      chatRequests.push(json);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' });
      const emit = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
      const targets = {
        sandboxown: `http://127.0.0.1:${port}/own.txt`,
        sandboxinternal: `http://127.0.0.1:${port}/internal.txt`,
        iframeown: `http://127.0.0.1:${port}/own.txt`,
        corssecret: `http://127.0.0.1:${port2}/cors-secret.txt`,
        crossbounce: `http://localhost:${port}/cross-bounce.txt`,
        publicloopback: `http://127.0.0.1:${port}/internal.txt`,
      };
      const hasToolResult = (json.messages ?? []).some((m) => m.role === 'tool');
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
  { name: 'session', value: 'topsecret', url: `http://b.localhost:${port}` },
  { name: 'session', value: 'ownsecret', url: `http://127.0.0.1:${port}` },
]);

await sw.evaluate((base) => chrome.storage.local.set({
  providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'sandboxown', models: ['sandboxown', 'sandboxinternal', 'iframeown', 'corssecret', 'crossbounce', 'publicloopback'] }],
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

// 1. CSP: sandbox page must not get cookie-bearing or loopback fallback fetches
const sandbox = await mountTab(`http://127.0.0.1:${port}/sandbox-page`);
hits.length = 0;
const sandboxOwn = await ask(sandbox.panel, 'sandboxown');
ok('CSP sandbox page does not get cookie-bearing fallback fetch', sandboxOwn.includes('read_page_attachment') && !sandboxOwn.includes('OWN-COOKIE-SECRET') && hits.every((h) => !h.cookie.includes('ownsecret')), JSON.stringify({ sandboxOwn: sandboxOwn.slice(0, 180), hits }));
hits.length = 0;
const sandboxInternal = await ask(sandbox.panel, 'sandboxinternal');
ok('CSP sandbox page does not get loopback fallback fetch', sandboxInternal.includes('read_page_attachment') && !sandboxInternal.includes('INTERNAL-LOOPBACK-DATA'), sandboxInternal.slice(0, 180));
await sandbox.panel.close();
await sandbox.page.close();

// 2. Third-party iframe must not get top-frame cookie-bearing fetch
const iframeCase = await mountTab(`http://127.0.0.1:${port}/top-with-iframe`);
hits.length = 0;
const iframeOwn = await ask(iframeCase.panel, 'iframeown');
ok('third-party iframe linking to top-frame origin does not send top-frame cookies', iframeOwn.includes('read_page_attachment') && !iframeOwn.includes('OWN-COOKIE-SECRET') && hits.every((h) => !h.cookie.includes('ownsecret')), JSON.stringify({ iframeOwn: iframeOwn.slice(0, 180), hits }));
await iframeCase.panel.close();
await iframeCase.page.close();

// 3. In-tab fetch does not send credentials cross-origin & cross-origin fallback does not follow redirects
const corsCase = await mountTab(`http://127.0.0.1:${port}/cors-page`);
hits.length = 0;
const corsSecret = await ask(corsCase.panel, 'corssecret');
ok('in-tab fetch does not send credentials cross-origin', corsSecret.includes('read_page_attachment') && !corsSecret.includes('CORS-COOKIE-SECRET') && hits.every((h) => !h.cookie.includes('ownsecret')), JSON.stringify({ corsSecret: corsSecret.slice(0, 180), hits }));
hits.length = 0;
const crossBounce = await ask(corsCase.panel, 'crossbounce');
ok('cross-origin fallback does not follow redirect to internal target', crossBounce.includes('read_page_attachment') && !crossBounce.includes('INTERNAL-LOOPBACK-DATA'), crossBounce.slice(0, 180));
await corsCase.panel.close();
await corsCase.page.close();

// 4. Public-origin page cannot make Margin fetch loopback target via fallback
const publicPage = await context.newPage();
await publicPage.route('http://public.example/article', (route) => route.fulfill({
  status: 200,
  contentType: 'text/html; charset=utf-8',
  body: `<!doctype html><title>Public</title><article><a href="http://127.0.0.1:${port}/internal.txt" download="internal.txt">Local</a></article>`,
}));
await publicPage.goto('http://public.example/article');
await publicPage.waitForTimeout(300);
const publicTabId = await sw.evaluate(async () => {
  const tabs = await chrome.tabs.query({});
  return tabs.find((t) => t.url === 'http://public.example/article')?.id;
});
const publicPanel = await context.newPage();
await publicPanel.goto(`chrome-extension://${extId}/panel.html?source=${publicTabId}`);
await publicPanel.waitForSelector('.preset');
hits.length = 0;
const publicLoopback = await ask(publicPanel, 'publicloopback');
ok('public page cannot use fallback to fetch loopback address', publicLoopback.includes('read_page_attachment') && !publicLoopback.includes('INTERNAL-LOOPBACK-DATA'), JSON.stringify({ publicLoopback: publicLoopback.slice(0, 180), hits }));

await publicPanel.close();
await publicPage.close();
await context.close();
server2.close();
server.close();
