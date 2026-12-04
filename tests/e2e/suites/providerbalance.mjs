import { createServer } from 'node:http';
import { setup, ok, ext, showPane } from '../harness.mjs';

const replies = {
  '/multi/user/balance': { is_available: true, balance_infos: [{ currency: 'USD', total_balance: '2.00' }, { currency: 'cny', total_balance: '30.00' }, { currency: '', total_balance: '5.00' }, { currency: ['EUR'], total_balance: '7.00' }] },
  '/models': { data: [{ id: 'm-a' }] },
  '/capped/api/v1/key': { data: { limit: 20, limit_remaining: 7.25, effective_budget: { remaining_usd: 3.5 }, usage: 12.75 } },
  '/user/balance': { is_available: true, balance_infos: [{ currency: 'USD', total_balance: '12.40', granted_balance: '0.00', topped_up_balance: '12.40' }] },
  '/api/v1/key': { data: { limit: null, limit_remaining: null, effective_budget: null, usage: 1.5 } },
  '/v1/users/me/balance': { code: 0, data: { available_balance: 49.58894, voucher_balance: 46.58893, cash_balance: 3.00001 }, status: true },
};
const hits = [];
let flakyCalls = 0;
let softCalls = 0;
const billing = createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();

    return;
  }
  hits.push({ url: req.url, auth: req.headers.authorization ?? '' });
  if (req.url.startsWith('/flaky') && ++flakyCalls === 1) {
    res.writeHead(503, cors);
    res.end();

    return;
  }
  if (req.url.startsWith('/soft') && ++softCalls === 1) {
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: 1, status: false }));

    return;
  }
  const reply = Object.entries(replies).find(([path]) => req.url.endsWith(path))?.[1];
  const status = req.headers.authorization === 'Bearer bad' ? 401 : reply ? 200 : 404;
  res.writeHead(status, { ...cors, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(status === 200 ? reply : { error: { message: 'no' } }));
});
await new Promise((resolve) => billing.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${billing.address().port}`;
const providers = [
  { id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base },
  { id: 'or', preset: 'openrouter', label: 'OpenRouter', baseUrl: `${base}/api/v1` },
  { id: 'orcap', preset: 'openrouter', label: 'OpenRouter capped', baseUrl: `${base}/capped/api/v1` },
  { id: 'km', preset: 'kimi', label: 'Kimi', baseUrl: `${base}/v1` },
  { id: 'flaky', preset: 'deepseek', label: 'DeepSeek flaky', baseUrl: `${base}/flaky` },
  { id: 'multi', preset: 'deepseek', label: 'DeepSeek two currencies', baseUrl: `${base}/multi` },
  { id: 'soft', preset: 'kimi', label: 'Kimi soft error', baseUrl: `${base}/soft/v1` },
  { id: 'gm', preset: 'gemini', label: 'Gemini', baseUrl: `${base}/gm` },
  { id: 'bad', preset: 'deepseek', label: 'DeepSeek bad key', baseUrl: `${base}/bad` },
  { id: 'nokey', preset: 'deepseek', label: 'DeepSeek no key', baseUrl: `${base}/nokey` },
].map((provider) => ({ ...provider, defaultModel: 'm-a', models: ['m-a'] }));
const { context, server } = await setup({ storage: {
  barExpanded: true,
  providers,
  providerChain: providers.map(({ id }) => ({ id, enabled: true })),
  providerKeys: { ds: 'k', or: 'k', orcap: 'k', km: 'k', flaky: 'k', multi: 'k', soft: 'k', gm: 'k', bad: 'bad' },
} });
const options = await context.newPage();
await options.clock.install();
await options.goto(`chrome-extension://${ext}/options.html`);
await showPane(options, 'providers');
await options.waitForSelector('.provider[data-id="km"] .provider-balance', { timeout: 5000 }).catch(() => {});
await options.waitForTimeout(500);
const lines = () => options.$$eval('.provider', (items) => Object.fromEntries(items.map((item) => [item.dataset.id, [...item.querySelectorAll('.provider-balance')].map((line) => line.textContent)])));
const shown = await lines();
console.log(JSON.stringify(shown));
ok('DeepSeek shows what is left', shown.ds?.length === 1 && /^Còn 12,40/.test(shown.ds[0]), JSON.stringify(shown.ds));
ok('OpenRouter with no cap shows what was spent', shown.or?.length === 1 && /^Đã dùng 1,50/.test(shown.or[0]), JSON.stringify(shown.or));
ok('OpenRouter with a budget shows the budget that runs out first', shown.orcap?.length === 1 && /^Còn 3,50/.test(shown.orcap[0]), JSON.stringify(shown.orcap));
ok('Kimi shows what is left', shown.km?.length === 1 && /^Còn 49,59/.test(shown.km[0]), JSON.stringify(shown.km));
ok('DeepSeek shows every currency that has money left', shown.multi?.length === 1 && /2,00/.test(shown.multi[0]) && /30,00/.test(shown.multi[0]) && !/7,00/.test(shown.multi[0]), JSON.stringify(shown.multi));
ok('a failed reading shows nothing at first', shown.flaky?.length === 0);
ok('a provider with no balance API shows nothing', shown.gm?.length === 0);
ok('a rejected key shows nothing', shown.bad?.length === 0);
ok('a provider with no key shows nothing', shown.nokey?.length === 0);
ok('balance calls carry the key', hits.filter((hit) => !hit.url.startsWith('/bad')).every((hit) => hit.auth === 'Bearer k'), JSON.stringify(hits));
ok('no call goes to a provider without a balance API or a key', !hits.some((hit) => hit.url.startsWith('/gm') || hit.url.startsWith('/nokey')), JSON.stringify(hits));
const before = hits.filter((hit) => !/^\/(flaky|bad|soft)\//.test(hit.url)).length;
await options.dragAndDrop('.provider[data-id="km"] .drag-handle', '.provider[data-id="ds"] .drag-handle').catch(() => {});
await options.evaluate(() => document.querySelector('.provider[data-id="ds"] [data-action="edit"]').click());
await options.waitForTimeout(500);
const again = await lines();
ok('a redraw keeps one balance line per provider', ['ds', 'or', 'km'].every((id) => again[id]?.length === 1), JSON.stringify(again));
ok('a redraw does not ask again for a reading it has', hits.filter((hit) => !/^\/(flaky|bad|soft)\//.test(hit.url)).length === before, JSON.stringify(hits));
ok('a redraw asks again after a failed reading', again.flaky?.length === 1 && /^Còn 12,40/.test(again.flaky[0]), JSON.stringify(again.flaky));
ok('a redraw asks again after a reply with no balance', again.soft?.length === 1 && /^Còn 49,59/.test(again.soft[0]), JSON.stringify(again.soft));
const beforeClock = hits.length;
await options.clock.fastForward('02:00');
await options.dragAndDrop('.provider[data-id="ds"] .drag-handle', '.provider[data-id="km"] .drag-handle').catch(() => {});
await options.waitForTimeout(500);
ok('a redraw after a while reads the balance again', hits.slice(beforeClock).some((hit) => hit.url === '/user/balance'), JSON.stringify(hits.slice(beforeClock)));
const badBeforeTyping = hits.filter((hit) => hit.url.startsWith('/bad')).length;
await options.fill('.provider[data-id="ds"] [data-field="key"]', 'other');
ok('editing the key drops the old balance', (await lines()).ds.length === 0);
await options.fill('.provider[data-id="ds"] [data-field="key"]', 'k');
await options.waitForTimeout(300);
ok('putting the saved key back shows its balance again', /^Còn 12,40/.test((await lines()).ds[0] ?? ''), JSON.stringify(await lines()));
await options.fill('.provider[data-id="ds"] [data-field="key"]', 'other');
await options.evaluate(() => document.querySelector('.provider[data-id="or"] [data-action="edit"]').click());
await options.fill('.provider[data-id="or"] [data-field="baseUrl"]', `${base}/moved/api/v1`);
ok('editing the base URL drops the old balance', (await lines()).or.length === 0);
ok('typing does not ask again for a rejected key', hits.filter((hit) => hit.url.startsWith('/bad')).length === badBeforeTyping, JSON.stringify(hits.filter((hit) => hit.url.startsWith('/bad'))));
await options.click('.provider[data-id="or"] [data-action="test"]');
await options.waitForTimeout(800);
await options.dragAndDrop('.provider[data-id="ds"] .drag-handle', '.provider[data-id="km"] .drag-handle').catch(() => {});
await options.waitForTimeout(500);
ok('no balance call goes to an unsaved key or base URL, even after Test', !hits.some((hit) => hit.url === '/moved/api/v1/key' || hit.auth === 'Bearer other'), JSON.stringify(hits));
ok('a redraw shows no balance for unsaved edits', (await lines()).ds.length === 0 && (await lines()).or.length === 0);
await options.fill('.provider[data-id="ds"] [data-field="key"]', 'k');
await options.click('form .save');
await options.waitForTimeout(800);
ok('saving shows the balance of the saved key again', /^Còn 12,40/.test((await lines()).ds[0] ?? ''), JSON.stringify(await lines()));
await options.evaluate((url) => { document.querySelector('form .save').click(); const input = document.querySelector('.provider[data-id="or"] [data-field="baseUrl"]'); input.value = url; input.dispatchEvent(new Event('input', { bubbles: true })); }, `${base}/race/api/v1`);
await options.waitForTimeout(800);
ok('an edit made while saving is not taken as saved', !hits.some((hit) => hit.url.startsWith('/race')) && !(await options.$eval('form .save', (button) => button.disabled)), JSON.stringify(hits.slice(-3)));
await options.clock.fastForward('02:00');
const beforeSave = hits.length;
await options.evaluate(() => { const box = document.getElementById('closeOutside'); box.checked = !box.checked; box.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('form .save').click(); });
await options.waitForTimeout(800);
ok('saving after a while reads a shown balance again', hits.slice(beforeSave).some((hit) => hit.url === '/v1/users/me/balance'), JSON.stringify(hits.slice(beforeSave)));
const list = await options.locator('.provider[data-id="ds"]').boundingBox();
const clip = { x: list.x, y: list.y, width: list.width, height: list.height * 3.2 };
await options.screenshot({ path: 'providerbalance.png', clip });
await options.emulateMedia({ colorScheme: 'dark' });
await options.waitForTimeout(100);
await options.screenshot({ path: 'providerbalance-dark.png', clip });
await context.close();
server.close();
billing.close();
