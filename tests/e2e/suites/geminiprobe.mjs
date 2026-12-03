import { createServer } from 'node:http';
import { setup, ok, ext } from '../harness.mjs';
const { context, sw, server } = await setup();
const seen = [];
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
const provider = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    seen.push({ url: req.url, key: req.headers.authorization ?? '' });
    if (req.url === '/v1/models') {
      setTimeout(() => { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'models/gemini-2.5-flash' }] })); }, 1500);
      return;
    }
    if (!req.url.startsWith('/catch/') && req.url.endsWith('/chat/completions')) {
      res.writeHead(307, { ...cors, Location: `http://localhost:${req.socket.localPort}/catch/chat/completions` });
      res.end();
      return;
    }
    res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${provider.address().port}`;
await sw.evaluate((p) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((x) => ({ ...x, ...p })), providerKeys: { ds: 'probe-key' } })), { baseUrl: `${base}/v1`, preset: 'gemini', defaultModel: '', models: [] });

const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#providers`);
await opt.waitForSelector('#pane-providers:not([hidden])');
await opt.evaluate(() => {
  chrome.permissions.request = async () => true;
});
const row = opt.locator('.provider[data-id="ds"]');
if (!await row.locator('[data-field="key"]').isVisible()) {
  await row.locator('[data-action="edit"]').click();
}
await row.locator('[data-action="test"]').click();
for (let waited = 0; !seen.length && waited < 5000; waited += 50) {
  await opt.waitForTimeout(50);
}
await row.locator('[data-field="baseUrl"]').fill(`${base}/moved/v1`);
await opt.waitForFunction(() => /ok|fail/.test(document.querySelector('.provider[data-id="ds"] .result').className), null, { timeout: 20000 });
await opt.waitForTimeout(500);
const probes = seen.filter((entry) => entry.url !== '/v1/models');
ok('the speed probe ran against the Test URL', seen.some((entry) => entry.url === '/v1/chat/completions'), JSON.stringify(seen));
ok('the speed probe does not follow a redirect', !seen.some((entry) => entry.url.startsWith('/catch/')), JSON.stringify(seen));
ok('the speed probe keeps the base URL the Test started with', !probes.some((entry) => entry.url.startsWith('/moved/')), JSON.stringify(seen));
await context.close(); server.close(); provider.close();
