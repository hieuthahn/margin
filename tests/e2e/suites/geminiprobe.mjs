import { createServer } from 'node:http';
import { setup, ok, ext } from '../harness.mjs';
const { context, sw, server } = await setup();
const seen = [];
const parked = [];
const fixtureModels = ['models/gemini-2.0-flash', 'models/gemini-2.5-flash', 'models/gemini-2.5-flash-lite'];
let onRequest = () => {};
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
const provider = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    seen.push({ url: req.url, key: req.headers.authorization ?? '' });
    onRequest();
    const sendModels = () => { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: fixtureModels.map((id) => ({ id })) })); };
    if (req.url === '/early/v1/models') {
      parked.push(sendModels);
      return;
    }
    if (req.url === '/v1/models') {
      sendModels();
      return;
    }
    if (!req.url.startsWith('/catch/') && req.url.endsWith('/chat/completions')) {
      parked.push(() => { res.writeHead(307, { ...cors, Location: `http://localhost:${req.socket.localPort}/catch/chat/completions` }); res.end(); });
      return;
    }
    res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${provider.address().port}`;
const arrival = (check) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('the expected request never reached the provider')), 10000);
  onRequest = () => check() && (clearTimeout(timer), resolve());
  onRequest();
});
const releaseParked = () => parked.splice(0).forEach((send) => send());
await sw.evaluate((p) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((x) => ({ ...x, ...p })), providerKeys: { ds: 'probe-key' } })), { baseUrl: `${base}/v1`, preset: 'gemini', defaultModel: '', models: [] });

const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#providers`);
await opt.waitForSelector('#pane-providers:not([hidden])');
await opt.evaluate(() => {
  chrome.permissions.request = async () => true;
  window.inFlight = 0;
  const track = (promise) => {
    window.inFlight += 1;

    return promise.finally(() => setTimeout(() => { window.inFlight -= 1; }));
  };
  const send = window.fetch.bind(window);
  window.fetch = (...args) => track(send(...args));
  const readJson = Response.prototype.json;
  Response.prototype.json = function json () { return track(readJson.call(this)); };
});
const settled = () => opt.waitForFunction(() => window.inFlight === 0, null, { timeout: 10000 });
const row = opt.locator('.provider[data-id="ds"]');
if (!await row.locator('[data-field="key"]').isVisible()) {
  await row.locator('[data-action="edit"]').click();
}
const picker = row.locator('[data-field="defaultModel"]');
const pickerOpen = async (open) => opt.waitForFunction(([dd, want]) => dd.querySelector('.dd-pop').matches(':popover-open') === want, [await picker.elementHandle(), open], { timeout: 5000 });
const pickerModels = async () => {
  await picker.locator('.dd-input').click();
  await pickerOpen(true);
  const options = await picker.locator('[role="option"]').allTextContents();
  await picker.locator('.dd-input').press('Escape');
  await pickerOpen(false);

  return options;
};
const status = async () => ({ cls: await row.locator('.result').getAttribute('class'), text: await row.locator('.result').textContent() });
const untouched = async (label) => {
  const shown = await status();
  ok(`${label}: the stale Test leaves the status empty`, shown.cls === 'result' && shown.text === '', JSON.stringify(shown));
  ok(`${label}: the stale Test leaves the default model empty`, await picker.evaluate((dd) => dd.value) === '', await picker.evaluate((dd) => dd.value));
  const listed = await pickerModels();
  ok(`${label}: the model picker lists none of the stale models`, !listed.some((option) => fixtureModels.includes(option)), JSON.stringify(listed));
};

await row.locator('[data-field="baseUrl"]').fill(`${base}/early/v1`);
await row.locator('[data-action="test"]').click();
await arrival(() => seen.some((entry) => entry.url === '/early/v1/models'));
await row.locator('[data-field="baseUrl"]').fill(`${base}/early-moved/v1`);
releaseParked();
await settled();
ok('a Test whose base URL changed during the model list sends no speed probe to either URL', !seen.some((entry) => entry.url.endsWith('/chat/completions')), JSON.stringify(seen));
await untouched('URL changed during the model list');

await row.locator('[data-field="baseUrl"]').fill(`${base}/v1`);
await row.locator('[data-action="test"]').click();
await arrival(() => seen.filter((entry) => entry.url === '/v1/chat/completions').length === 3);
await row.locator('[data-field="baseUrl"]').fill(`${base}/moved/v1`);
const listedDuringProbe = await pickerModels();
ok('while the stale speed probe runs the model picker lists none of its models', !listedDuringProbe.some((option) => fixtureModels.includes(option)), JSON.stringify(listedDuringProbe));
releaseParked();
await settled();
await untouched('URL changed during the speed probe');

const probesSoFar = seen.filter((entry) => entry.url === '/v1/chat/completions').length;
await row.locator('[data-field="baseUrl"]').fill(`${base}/v1`);
await row.locator('[data-action="test"]').click();
await arrival(() => seen.filter((entry) => entry.url === '/v1/chat/completions').length === probesSoFar + 3);
await row.locator('[data-field="baseUrl"]').fill(`${base}/moved/v1`);
await row.locator('[data-field="baseUrl"]').fill(`${base}/v1`);
releaseParked();
await settled();
await untouched('URL changed and changed back during the speed probe');
await row.locator('[data-field="baseUrl"]').fill(`${base}/moved/v1`);
await picker.locator('.dd-input').fill('models/typed-model');
await opt.evaluate(() => document.getElementById('options').requestSubmit());
await opt.waitForFunction(() => document.querySelector('#status').textContent === 'Đã lưu.', null, { timeout: 5000 }).catch(() => {});
const stored = (await sw.evaluate(() => chrome.storage.local.get('providers'))).providers.find((p) => p.id === 'ds');
ok('Save after the stale speed probe keeps its models out of the new base URL', stored.baseUrl === `${base}/moved/v1` && stored.defaultModel === 'models/typed-model' && !stored.models.some((model) => fixtureModels.includes(model)), JSON.stringify(stored));

const probes = seen.filter((entry) => entry.url !== '/v1/models');
ok('the speed probe ran against the Test URL', seen.some((entry) => entry.url === '/v1/chat/completions'), JSON.stringify(seen));
ok('the speed probe does not follow a redirect', !seen.some((entry) => entry.url.startsWith('/catch/')), JSON.stringify(seen));
ok('the speed probe keeps the base URL the Test started with', !probes.some((entry) => entry.url.startsWith('/moved/') || entry.url.startsWith('/early-moved/')), JSON.stringify(seen));
await context.close(); server.close(); provider.close();
