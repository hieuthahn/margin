import { createServer } from 'node:http';
import { setup, ok, ext, showPane } from '../harness.mjs';

const { context, sw, server } = await setup();
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
const parked = { unauthorized: [], probes: [] };
const fixtureModels = ['models/gemini-2.0-flash', 'models/gemini-2.5-flash', 'models/gemini-2.5-flash-lite'];
const provider = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    if (req.url.endsWith('/models')) {
      if (req.headers.authorization === 'Bearer wrong-key') {
        parked.unauthorized.push(() => { res.writeHead(401, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Invalid API key' } })); });
        return;
      }
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: fixtureModels.map((id) => ({ id })) }));
      return;
    }
    if (req.url.endsWith('/chat/completions')) {
      parked.probes.push(() => { res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' }); res.end('data: [DONE]\n\n'); });
      return;
    }
    res.writeHead(404, cors);
    res.end();
  });
});
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${provider.address().port}`;
const until = async (check) => {
  for (let waited = 0; waited < 10000 && !check(); waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

await sw.evaluate((baseUrl) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, baseUrl, defaultModel: 'm-a' })), providerKeys: { ds: 'wrong-key' } })), `${base}/v1`);
const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#providers`);
await showPane(opt, 'providers');
await opt.evaluate(() => { chrome.permissions.request = async () => true; });
const row = opt.locator('.provider[data-id="ds"]');
if (!await row.locator('[data-field="key"]').isVisible()) {
  await row.locator('[data-action="edit"]').click();
}
const result = async () => ({ text: await row.locator('.result').textContent(), cls: await row.locator('.result').getAttribute('class') });

await row.locator('[data-action="test"]').click();
await until(() => parked.unauthorized.length === 1);
const raced = parked.unauthorized.length === 1;
await row.locator('[data-field="key"]').fill('right-key');
await row.locator('[data-action="test"]').click();
await opt.waitForFunction(() => document.querySelector('.provider[data-id="ds"] .result').classList.contains('ok'), null, { timeout: 8000 }).catch(() => {});
parked.unauthorized.splice(0).forEach((send) => send());
await opt.waitForTimeout(600);
const latest = await result();
ok('a late 401 from an earlier Test does not replace the newer Connected result', raced && latest.cls.includes('ok') && !latest.cls.includes('fail') && !latest.text.includes('401'), JSON.stringify({ raced, ...latest }));

await opt.evaluate(async () => {
  const { providers } = await chrome.storage.local.get('providers');
  await chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, preset: 'gemini', defaultModel: '' })), providerKeys: { ds: 'right-key' } });
});
await opt.reload();
await showPane(opt, 'providers');
await opt.evaluate(() => { chrome.permissions.request = async () => true; });
if (!await row.locator('[data-field="key"]').isVisible()) {
  await row.locator('[data-action="edit"]').click();
}
await row.locator('[data-field="baseUrl"]').fill(`${base}/g/v1`);
await opt.evaluate(() => {
  const field = document.querySelector('.provider[data-id="ds"] [data-field="defaultModel"]');
  field.value = '';
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
await row.locator('[data-action="test"]').click();
await until(() => parked.probes.length > 0);
const probing = { probes: parked.probes.length, ...(await result()) };
await opt.evaluate(() => {
  const field = document.querySelector('.provider[data-id="ds"] [data-field="defaultModel"]');
  field.value = 'models/my-own-model';
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
parked.probes.splice(0).forEach((send) => send());
await opt.waitForFunction(() => /ok|fail/.test(document.querySelector('.provider[data-id="ds"] .result').className), null, { timeout: 8000 }).catch(() => {});
await opt.waitForTimeout(400);
const typed = await opt.$eval('.provider[data-id="ds"] [data-field="defaultModel"]', (field) => field.value);
ok('a default model typed while the Gemini speed probe runs survives the probe', probing.probes > 0 && typed === 'models/my-own-model', JSON.stringify({ typed, probing, ...(await result()) }));
await context.close(); server.close(); provider.close();
