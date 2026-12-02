import { createServer } from 'node:http';
import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { ok, panelUrl } from '../harness.mjs';

const cookieHits = [];
const chatRequests = [];

const server = createServer((req, res) => {
  const port = req.socket.localPort;
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const cookie = req.headers.cookie ?? '';
    if (req.url === '/page' || req.url === '/csp-page') {
      const headers = { 'Content-Type': 'text/html; charset=utf-8' };
      if (req.url === '/csp-page') {
        headers['Content-Security-Policy'] = "connect-src 'none'";
      }
      res.writeHead(200, headers);
      res.end([
        '<!doctype html><title>Attachment security test</title><article><h1>Files</h1>',
        `<a href="http://localhost:${port}/secret.txt" download="secret.txt">Cross secret</a>`,
        `<a href="http://127.0.0.1:${port}/bounce.txt" download="bounce.txt">Bounce secret</a>`,
        `<a href="http://localhost:${port}/public.txt" download="public.txt">Cross public</a>`,
        `<a href="http://127.0.0.1:${port}/own.txt" download="own.txt">Own secret</a>`,
        '</article>',
      ].join(''));
      return;
    }
    if (req.url === '/secret.txt') {
      cookieHits.push({ url: req.url, host: req.headers.host, cookie });
      if (cookie.includes('session=topsecret')) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('SECRET-COOKIE-DATA');
      } else {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('forbidden');
      }
      return;
    }
    if (req.url === '/bounce.txt') {
      res.writeHead(302, { Location: `http://localhost:${port}/secret.txt` });
      res.end();
      return;
    }
    if (req.url === '/public.txt') {
      cookieHits.push({ url: req.url, host: req.headers.host, cookie });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('PUBLIC-CROSS-DATA');
      return;
    }
    if (req.url === '/own.txt') {
      cookieHits.push({ url: req.url, host: req.headers.host, cookie });
      if (cookie.includes('session=ownsecret')) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('OWN-COOKIE-DATA');
      } else {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('forbidden');
      }
      return;
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      const json = JSON.parse(body || '{}');
      chatRequests.push(json);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' });
      const emit = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
      const targetByModel = {
        direct: `http://localhost:${port}/secret.txt`,
        bounce: `http://127.0.0.1:${port}/bounce.txt`,
        pub: `http://localhost:${port}/public.txt`,
        own: `http://127.0.0.1:${port}/own.txt`,
      };
      const hasToolResult = (json.messages ?? []).some((message) => message.role === 'tool');
      if (!hasToolResult && json.tools?.some((tool) => tool.function.name === 'read_page_attachment')) {
        emit({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read_page_attachment', arguments: JSON.stringify({ url: targetByModel[json.model] }) } }] } }] });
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

await context.addCookies([
  { name: 'session', value: 'topsecret', url: `http://localhost:${port}` },
  { name: 'session', value: 'ownsecret', url: `http://127.0.0.1:${port}` },
]);

await sw.evaluate((base) => chrome.storage.local.set({
  providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'direct', models: ['direct', 'bounce', 'pub', 'own'] }],
  providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { ds: 'k' },
  browserTools: [],
  barExpanded: true,
}), `http://127.0.0.1:${port}/v1`);

async function mountPage (path) {
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}${path}`);
  await page.evaluate((src) => {
    const frame = document.createElement('iframe');
    frame.src = src;
    frame.id = 'crest';
    frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
    document.body.append(frame);
  }, await panelUrl(sw));
  const panel = await (await page.waitForSelector('#crest')).contentFrame();
  await panel.waitForSelector('.preset');
  return { page, panel };
}

async function ask (panel, model) {
  await sw.evaluate((name) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((provider) => ({ ...provider, defaultModel: name })) })), model);
  await panel.click('#new-chat');
  const before = chatRequests.length;
  await panel.fill('#prompt', `Read ${model}`);
  await panel.press('#prompt', 'Enter');
  await panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
  return JSON.stringify(chatRequests.slice(before).at(-1)?.messages.filter((message) => message.role === 'tool') ?? []);
}

const { page, panel } = await mountPage('/page');

cookieHits.length = 0;
const directResult = await ask(panel, 'direct');
ok('cross-origin fallback does not send cookies or read cookie-gated data', !directResult.includes('SECRET-COOKIE-DATA') && cookieHits.every((hit) => !hit.cookie.includes('topsecret')), JSON.stringify({ directResult: directResult.slice(0, 200), cookieHits }));

cookieHits.length = 0;
const bounceResult = await ask(panel, 'bounce');
ok('same-origin redirect to another origin does not leak cookies in fallback', !bounceResult.includes('SECRET-COOKIE-DATA') && cookieHits.every((hit) => !hit.cookie.includes('topsecret')), JSON.stringify({ bounceResult: bounceResult.slice(0, 200), cookieHits }));

cookieHits.length = 0;
const publicResult = await ask(panel, 'pub');
ok('cross-origin public attachment still downloads without cookies', publicResult.includes('PUBLIC-CROSS-DATA') && cookieHits.every((hit) => !hit.cookie.includes('topsecret')), JSON.stringify({ publicResult: publicResult.slice(0, 200), cookieHits }));

await page.close();

const { page: cspPage, panel: cspPanel } = await mountPage('/csp-page');
cookieHits.length = 0;
const ownResult = await ask(cspPanel, 'own');
ok('same-origin fallback still sends cookies when page CSP blocks fetch', ownResult.includes('OWN-COOKIE-DATA'), ownResult.slice(0, 200));

await cspPage.close();
await context.close();
server.close();
