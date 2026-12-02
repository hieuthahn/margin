import { createServer } from 'node:http';
import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { ok } from '../harness.mjs';

const chatRequests = [];

const server = createServer((req, res) => {
  const port = req.socket.localPort;
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    if (req.url === '/top-both') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Top with duplicate link</title><article><h1>Top</h1><a href="http://localhost:${port}/child-doc.txt" download="child-doc.txt">Shared link</a></article><iframe src="http://localhost:${port}/child-frame"></iframe>`);
      return;
    }
    if (req.url === '/child-frame') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Child</title><a href="http://localhost:${port}/child-doc.txt" download="child-doc.txt">Shared link</a>`);
      return;
    }
    if (req.url === '/child-doc.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('CHILD-ORIGIN-DOC-OK');
      return;
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      const json = JSON.parse(body || '{}');
      chatRequests.push(json);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' });
      const emit = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
      const hasToolResult = (json.messages ?? []).some((m) => m.role === 'tool');
      if (!hasToolResult && json.tools?.some((tool) => tool.function.name === 'read_page_attachment')) {
        emit({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read_page_attachment', arguments: JSON.stringify({ url: `http://localhost:${port}/child-doc.txt` }) } }] } }] });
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

await sw.evaluate((base) => chrome.storage.local.set({
  providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: ['m-a'] }],
  providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { ds: 'k' },
  browserTools: [],
  barExpanded: true,
}), `http://127.0.0.1:${port}/v1`);

const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/top-both`);
await page.waitForTimeout(300);
const tabId = await sw.evaluate(async (target) => {
  const tabs = await chrome.tabs.query({});
  return tabs.find((t) => t.url === target)?.id;
}, `http://127.0.0.1:${port}/top-both`);

const panel = await context.newPage();
await panel.goto(`chrome-extension://${extId}/panel.html?source=${tabId}`);
await panel.waitForSelector('.preset');

await panel.fill('#prompt', 'Read the shared link');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });

const toolResult = JSON.stringify(chatRequests.at(-1)?.messages.filter((m) => m.role === 'tool') ?? []);
ok('listAttachments prefers the same-origin iframe when top frame also lists the URL', toolResult.includes('CHILD-ORIGIN-DOC-OK'), toolResult.slice(0, 240));

await panel.close();
await page.close();
await context.close();
server.close();
