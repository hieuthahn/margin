import { createServer } from 'node:http';
import { setup, ok, ext, showPane } from '../harness.mjs';
const { context, sw, server } = await setup();
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
let arrived;
const slowArrived = new Promise((resolve) => { arrived = resolve; });
let releaseSlow;
const models = createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  const reply = (ids) => { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: ids.map((id) => ({ id })) })); };
  if (req.url.startsWith('/slow/')) {
    releaseSlow = () => reply(['stale-model']);
    arrived();
    return;
  }
  reply(['fresh-model']);
});
await new Promise((resolve) => models.listen(0, '127.0.0.1', resolve));
const root = `http://127.0.0.1:${models.address().port}`;
const storedDs = async () => (await sw.evaluate(() => chrome.storage.local.get('providers'))).providers.find((p) => p.id === 'ds');
const before = await storedDs();

const opt = await context.newPage();
await opt.goto(`chrome-extension://${ext}/options.html#providers`);
await showPane(opt, 'providers');
await opt.evaluate(() => {
  chrome.permissions.request = async () => true;
});
const row = opt.locator('.provider[data-id="ds"]');
if (!await row.locator('[data-field="key"]').isVisible()) {
  await row.locator('[data-action="edit"]').click();
}
await row.locator('[data-field="baseUrl"]').fill(`${root}/slow/v1`);
await row.locator('[data-action="test"]').click();
await slowArrived;
await row.locator('[data-field="baseUrl"]').fill(`${root}/fast/v1`);
releaseSlow();
await opt.waitForTimeout(800);
const result = { text: await row.locator('.result').textContent(), cls: await row.locator('.result').getAttribute('class') };
ok('a Test answer for the old base URL does not mark the new one Connected', !result.cls.includes('ok') && !result.text.includes('1'), JSON.stringify(result));
ok('the dropped Test left stored settings unchanged', JSON.stringify(await storedDs()) === JSON.stringify(before), JSON.stringify(await storedDs()));
const save = async () => {
  await opt.evaluate(() => document.getElementById('options').requestSubmit());
  await opt.waitForFunction(() => document.querySelector('#status').textContent === 'Đã lưu.', null, { timeout: 5000 }).catch(() => {});

  return storedDs();
};
const afterDrop = await save();
ok('Save after the dropped Test keeps the old base URL models out', afterDrop.baseUrl === `${root}/fast/v1` && !afterDrop.models.includes('stale-model'), JSON.stringify(afterDrop));

await row.locator('[data-action="test"]').click();
await opt.waitForFunction(() => /ok|fail/.test(document.querySelector('.provider[data-id="ds"] .result').className), null, { timeout: 8000 });
ok('a fresh Test on the new base URL still reports Connected', (await row.locator('.result').getAttribute('class')).includes('ok'), await row.locator('.result').textContent());
const saved = await save();
ok('Save after a fresh Test keeps the new base URL models', saved.models.includes('fresh-model') && !saved.models.includes('stale-model'), JSON.stringify(saved));
await context.close(); server.close(); models.close();
