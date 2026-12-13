import { mockSubscriptions, profiles } from '../subscription-fixture.mjs';
import { panelUrl, showPane } from '../harness.mjs';
import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock, log } from '../mock.mjs';
const server = await startMock();
const port = server.address().port;
const base = `http://127.0.0.1:${port}/v1`;
const ext = 'ddagmfenmpnjdoaaanejonjeafdoflka';
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true,
  locale: process.env.LOC ?? 'vi-VN',
  args: [`--lang=${process.env.LOC ?? 'vi-VN'}`, `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
const store = (v) => sw.evaluate((v) => chrome.storage.local.set(v), v);
const read = () => sw.evaluate(() => chrome.storage.local.get(null));
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);

// 1. migration from legacy providerMode
await store({ providerMode: 'chatgpt' });
const opt = await context.newPage();
opt.on('dialog', (d) => d.accept());
await opt.goto(`chrome-extension://${ext}/options.html#providers`);
await opt.waitForSelector('.provider');
const rows = await opt.$$eval('.provider', (items) => items.map((i) => [i.querySelector('strong').textContent, i.querySelector('[data-field=enabled]').checked]));
ok('migration chatgpt-only', JSON.stringify(rows) === JSON.stringify([['ChatGPT', true], ['Claude', false]]), JSON.stringify(rows));
ok('save disabled initially', await opt.$eval('.save', (b) => b.disabled));

// 2. add DeepSeek preset, point at mock, test connection
const pick = async (text) => { await opt.click('#provider-preset-slot input'); await opt.fill('#provider-preset-slot input', text); await opt.keyboard.press('Enter'); };
await pick('deeps');
await opt.click('#add-provider');
const item = opt.locator('.provider').last();
ok('editor open + key focused', await opt.evaluate(() => document.activeElement?.dataset.field === 'key'));
await item.locator('[data-field=baseUrl]').fill(base);
await item.locator('[data-field=key]').fill('k');
await item.locator('[data-action=test]').click();
await opt.waitForFunction(() => /Kết nối được|HTTP|Không/.test(document.querySelector('.provider:last-child .result').textContent));
ok('test connection lists models', (await item.locator('.result').textContent()).includes('3 model'), await item.locator('.result').textContent());
await item.locator('.dd[data-field=defaultModel] input').click();
await opt.waitForSelector('.dd-pop:popover-open .dd-opt');
const listed = await opt.$$eval('.dd-pop:popover-open .dd-opt-label', (o) => o.map((x) => x.textContent));
ok('model dropdown lists fetched models', listed.join() === 'm-a,m-b,think', listed.join());
await opt.keyboard.press('Enter');
ok('keyboard picks first model', (await opt.$eval('.provider:last-child .dd[data-field=defaultModel]', (d) => d.value)) === 'm-a');
// second provider with rate-limited model for fallback
await pick('grok');
await opt.click('#add-provider');
const xai = opt.locator('.provider', { hasText: 'Grok' });
await xai.locator('[data-field=baseUrl]').fill(base);
await xai.locator('[data-field=key]').fill('k2');
await xai.locator('.dd[data-field=defaultModel] input').fill('limited');
await opt.keyboard.press('Escape');
// move xai to top, disable chatgpt
for (let i = 0; i < 3; i++) { await xai.locator('[data-drag-handle]').focus(); await opt.keyboard.press('ArrowUp'); }
await opt.locator('.provider', { hasText: 'ChatGPT' }).locator('[data-field=enabled]').uncheck();
const heads = await opt.$$eval('.task[data-task="summary"] .route-provider', (t) => t.map((x) => x.textContent));
ok('task rows follow enabled order', JSON.stringify(heads) === JSON.stringify(['Grok (xAI)', 'DeepSeek']), JSON.stringify(heads));
await showPane(opt, 'general');
await opt.click('#language');
await opt.waitForSelector('.dd-pop:popover-open');
await opt.keyboard.press('ArrowDown'); await opt.keyboard.press('Enter');
ok('answer language dropdown via keyboard', (await opt.$eval('#language', (d) => d.value)) === 'Bahasa Indonesia', await opt.$eval('#language', (d) => d.value));
ok('no native select left', (await opt.$$('select')).length === 0);
await opt.click('#language'); await opt.keyboard.press('ArrowUp'); await opt.keyboard.press('Enter');
ok('save enabled after edits', !(await opt.$eval('.save', (b) => b.disabled)));
await opt.click('.save');
await opt.waitForFunction(() => document.querySelector('#status').textContent === 'Đã lưu.');
const saved = await read();
ok('providerMode removed', !('providerMode' in saved));
ok('keys stored apart', saved.providerKeys && Object.values(saved.providerKeys).sort().join() === 'k,k2' && !JSON.stringify(saved.providers).includes('"k"'), JSON.stringify(saved.providerKeys));
ok('chain order', saved.providerChain.map((s) => `${s.id.split('-')[0]}:${s.enabled}`).join() === 'xai:true,chatgpt:false,claude:false,deepseek:true', saved.providerChain.map((s) => `${s.id.split('-')[0]}:${s.enabled}`).join());
ok('save disabled after save', await opt.$eval('.save', (b) => b.disabled));
await opt.reload(); await opt.waitForSelector('.provider', { state: 'attached' });
ok('reload keeps snapshot clean', await opt.$eval('.save', (b) => b.disabled));

// 3. panel embedded in a real page: fallback xai(429) -> deepseek
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
await page.waitForTimeout(800);
const panel = page.frames().find((f) => f.url().includes('panel.html'));
const ask = async (text) => { await panel.fill('#prompt', text); await panel.press('#prompt', 'Enter'); };
log.length = 0;
await ask('Câu hỏi một');
await panel.waitForSelector('.message.assistant .reply-actions, .message.error', { timeout: 15000 });
const metas = await panel.$$eval('.message.meta', (m) => m.map((x) => x.textContent));
ok('fallback note', metas.some((t) => t.includes('Grok (xAI) hết lượt dùng, chuyển sang DeepSeek')), JSON.stringify(metas));
const reply1 = await panel.$eval('.message.assistant', (m) => m.textContent);
ok('reply streamed from deepseek', reply1.includes('Xin chào') && reply1.includes('DeepSeek · m-a'), reply1.slice(0, 120));
const first = log.filter((l) => l.url.endsWith('/chat/completions')).at(-1);
ok('first turn carries page_content', JSON.stringify(first.json.messages).includes('page_content'));
ok('HTTP system prompt has no Crest tools', !/crest|take_snapshot/i.test(JSON.stringify(first.json.messages[0])), first.json.messages[0].content.slice(-80));
const noCors = await opt.evaluate(async (url) => { try { const r = await fetch(url, { headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' } }); return `${r.status} ${(await r.json()).data.length}`; } catch (e) { return `ERR ${e.message}`; } }, `http://127.0.0.1:${port}/nocors/v1/models`);
ok('extension page reads a server without CORS headers', noCors === '200 3', noCors);
log.length = 0;
await ask('Câu hỏi hai');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length >= 2, null, { timeout: 15000 });
const second = log.filter((l) => l.url.endsWith('/chat/completions')).at(-1);
const msgs = second.json.messages;
ok('follow-up re-sends page + transcript', msgs.length === 4 && JSON.stringify(msgs.at(-1)).includes('page_content') && msgs[2].role === 'assistant', `${msgs.length} ${msgs.map((m) => m.role)}`);

// 4. DESIGN.md card for HTTP-only user
await store({ taskModels: { ...saved.taskModels, chat: { ...saved.taskModels.chat, [saved.providers.find((p) => p.preset === 'xai').id]: { model: 'designmd' } } } });
await ask('Xuất design');
await panel.waitForSelector('.design-md-status', { timeout: 15000 });
await panel.waitForFunction(() => !/Đang kiểm tra/.test(document.querySelector('.design-md-status').textContent), null, { timeout: 8000 });
ok('lint card says install host', (await panel.textContent('.design-md-status')) === 'Cài native host để chạy lint và xuất token', await panel.textContent('.design-md-status'));

// 5. CLI first without native host -> skipped, the HTTP provider answers with no fallback note
const cfg = await read();
await store({ providerChain: [{ id: 'claude', enabled: true }, ...cfg.providerChain.filter((s) => s.id !== 'claude').map((s) => ({ ...s, enabled: s.id.startsWith('deepseek') }))] });
const metasBefore = (await panel.$$('.message.meta')).length;
await ask('Câu bốn');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length >= 4, null, { timeout: 15000 });
const metas2 = await panel.$$eval('.message.meta', (m) => m.map((x) => x.textContent));
const newMetas = metas2.slice(metasBefore);
const lastReply = await panel.$$eval('.message.assistant', (all) => all.at(-1).textContent);
ok('native missing -> CLI skipped without a note', !newMetas.some((t) => t.includes('chuyển sang')) && lastReply.length > 0, JSON.stringify(newMetas));

// 6. stop mid-stream
await store({ providerChain: cfg.providerChain.map((s) => ({ ...s, enabled: s.id.startsWith('deepseek') })), taskModels: { ...cfg.taskModels, chat: { ...cfg.taskModels.chat, [cfg.providers.find((p) => p.preset === 'deepseek').id]: { model: 'slow' } } } });
await ask('Câu chậm');
await panel.waitForTimeout(500);
await panel.click('#stop, .stop-button, .composer button[aria-label*="Dừng"]').catch(async () => { await panel.press('#prompt', 'Escape'); });
await panel.waitForTimeout(500);
const last = await panel.$$eval('.message', (m) => m.at(-1).textContent);
ok('stop shows Đã dừng', last.includes('Đã dừng'), JSON.stringify(last.slice(0, 80)));
await page.screenshot({ path: 'panel.png' });
await opt.bringToFront(); await opt.setViewportSize({ width: 760, height: 1100 }); await showPane(opt, 'providers'); await opt.locator('.provider').last().locator('[data-action=edit]').click();
await opt.click('#provider-preset-slot input'); await opt.waitForTimeout(250); await opt.screenshot({ path: 'dd-preset.png' }); await opt.keyboard.press('Escape');
const chatgpt = opt.locator('.provider[data-id="chatgpt"]');
ok('a disabled CLI stays unavailable after reload until a login is detected', await chatgpt.locator('[data-field=enabled]').isDisabled());
await opt.evaluate(mockSubscriptions, { granted: true, reply: profiles });
await chatgpt.locator('[data-action="accounts"]').click();
await chatgpt.locator('.accounts .ghost').click();
await chatgpt.locator('.account').first().waitFor();
await opt.locator('.provider', { hasText: 'ChatGPT' }).locator('[data-field=enabled]').check(); await opt.waitForTimeout(250); await showPane(opt, 'tasks'); await opt.locator('.task').first().screenshot({ path: 'dd-effort.png' });
await opt.emulateMedia({ colorScheme: 'dark' }); await opt.locator('.dd[data-provider][data-models-of]').first().locator('input').click(); await opt.waitForTimeout(250); await opt.screenshot({ path: 'dd-model-dark.png' });
await context.close(); server.close();
