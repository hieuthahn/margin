import { setup, ok, ext } from '../harness.mjs';
const { context, sw, page, server, port, chats } = await setup();
const calls = [];
let mode = 'ok';
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
await context.route('https://api.anthropic.com/**', async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  calls.push({ path: url.pathname + url.search, headers: request.headers(), body: request.postData() ? JSON.parse(request.postData()) : null });
  if (url.pathname === '/v1/models') {
    const effort = { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: { supported: true }, max: { supported: true } };
    return route.fulfill({ json: { data: [
      { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', max_tokens: 128000, capabilities: { effort } },
      { id: 'claude-old', display_name: 'Claude Old', max_tokens: 8192, capabilities: { effort: { supported: false } } },
    ], has_more: false } });
  }
  if (mode === 'unauthorized') {
    return route.fulfill({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } });
  }
  const stop = mode === 'refusal' ? 'refusal' : 'end_turn';
  const text = mode === 'refusal' ? [] : [{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Xin chào ' } }, { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'từ Claude.' } }];
  return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse([
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 1200, cache_read_input_tokens: 34, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'secret plan' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    ...text,
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 56 } },
    { type: 'message_stop' },
  ]) });
});

await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: true }, { id: 'claude', enabled: false }] }));
const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html#providers`);
const presetLabels = await options.evaluate(() => [...document.querySelectorAll('#provider-preset-slot [role="option"], #provider-preset-slot option')].map((o) => o.textContent));
await options.evaluate(() => { const picker = document.querySelector('#provider-preset-slot .dd'); picker.value = 'anthropic'; });
await options.click('#add-provider');
const item = options.locator('#provider-list .provider-item, #provider-list > *').last();
await item.locator('[data-field="key"]').fill('sk-ant-test');
await item.locator('button[data-action="test"]').click();
await options.waitForFunction(() => [...document.querySelectorAll('#provider-list .result')].some((r) => r.classList.contains('ok') || r.classList.contains('fail')), null, { timeout: 5000 });
const result = await item.locator('.result').textContent();
const modelsCall = calls.find((c) => c.path.startsWith('/v1/models'));
ok('settings test lists Anthropic models with x-api-key and no bearer', /2/.test(result) && modelsCall?.headers['x-api-key'] === 'sk-ant-test' && !modelsCall.headers.authorization && modelsCall.headers['anthropic-version'] === '2023-06-01', JSON.stringify({ result, presets: presetLabels.filter((l) => /Anthropic/.test(l)), h: modelsCall && { k: modelsCall.headers['x-api-key'], a: modelsCall.headers.authorization } }));
await options.evaluate(() => { const dd = document.querySelector('#provider-list .dd[data-field="defaultModel"]:not([data-models-of="ds"])') ?? [...document.querySelectorAll('#provider-list .dd[data-field="defaultModel"]')].at(-1); dd.value = 'claude-opus-5-5'; dd.dispatchEvent(new Event('input', { bubbles: true })); });
await options.waitForTimeout(200);
const routes = await options.evaluate(() => [...document.querySelectorAll('#task-list .route')].filter((r) => r.closest('[data-task="chat"], .task-card') === r.closest('#task-list > *')).map((r) => {
  const track = r.querySelector('.effort-track')?.getBoundingClientRect();
  return { name: r.querySelector('.route-provider')?.textContent, api: r.classList.contains('is-api'), track: track && { x: Math.round(track.x), w: Math.round(track.width), h: Math.round(track.height) }, steps: r.querySelector('.effort-input')?.dataset.efforts };
}));
const firstCard = routes.slice(0, 3);
const anthropicRoute = firstCard.find((r) => /Anthropic/.test(r.name));
const cliRoute = firstCard.find((r) => r.name === 'ChatGPT');
const dsRoute = firstCard.find((r) => r.name === 'DeepSeek');
ok('Anthropic task row gets an effort slider with the model efforts', anthropicRoute?.steps === 'low,medium,high,xhigh,max', JSON.stringify(firstCard));
ok('Anthropic slider matches the CLI slider box', Boolean(anthropicRoute?.track && cliRoute?.track) && anthropicRoute.track.x === cliRoute.track.x && anthropicRoute.track.w === cliRoute.track.w && anthropicRoute.track.h === cliRoute.track.h, JSON.stringify([anthropicRoute?.track, cliRoute?.track]));
ok('OpenAI-compatible row keeps no slider', dsRoute && !dsRoute.track && dsRoute.api, JSON.stringify(dsRoute));
await options.close();

await sw.evaluate((port) => chrome.storage.local.set({
  providers: [{ id: 'an', preset: 'anthropic', label: 'Anthropic API (Claude)', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-opus-5-5', models: ['claude-old', 'claude-opus-5-5'], modelDetails: { 'claude-opus-5-5': { maxTokens: 128000, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }, 'claude-old': { maxTokens: 8192 } } }, { id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: `http://127.0.0.1:${port}/v1`, defaultModel: 'm-a', models: ['m-a'] }],
  taskModels: { chat: { an: { model: '', effort: 'high' } } },
  providerChain: [{ id: 'an', enabled: true }, { id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  providerKeys: { an: 'sk-ant-test', ds: 'k' },
}), port);
await page.reload();
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, `chrome-extension://${ext}/panel.html?embedded=1&tab=1`);
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.fill('#prompt', 'xin chào'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant')?.textContent.includes('từ Claude.'), null, { timeout: 10000 });
const first = calls.filter((c) => c.path === '/v1/messages').at(-1);
ok('chat goes to /v1/messages with Anthropic headers', first.headers['x-api-key'] === 'sk-ant-test' && first.headers['anthropic-dangerous-direct-browser-access'] === 'true' && !first.headers.authorization, JSON.stringify(Object.keys(first.headers)));
ok('task effort goes out as output_config.effort, max_tokens capped at 32000', first.body.output_config?.effort === 'high' && first.body.max_tokens === 32000, JSON.stringify({ o: first.body.output_config, m: first.body.max_tokens }));
ok('body carries model, max_tokens, stream, top-level system and a user turn', first.body.model === 'claude-opus-5-5' && first.body.max_tokens > 0 && first.body.stream === true && typeof first.body.system === 'string' && first.body.system.length > 20 && first.body.messages.length === 1 && first.body.messages[0].role === 'user' && first.body.messages[0].content.some((b) => b.type === 'text' && b.text.includes('xin chào')), JSON.stringify(first.body).slice(0, 200));
const reply = await panel.$eval('.message.assistant', (m) => m.textContent);
ok('reply shows streamed text and hides thinking', reply.includes('Xin chào từ Claude.') && !reply.includes('secret plan'));
await panel.waitForFunction(() => [...document.querySelectorAll('.message.assistant *')].some((e) => /↑/.test(e.textContent) && e.children.length === 0), null, { timeout: 5000 }).catch(() => {});
const badge = await panel.evaluate(() => [...document.querySelectorAll('.message.assistant *')].find((e) => /↑/.test(e.textContent) && e.children.length === 0)?.textContent ?? '');
ok('usage counts input with cache reads and output', /↑1[.,]2k/i.test(badge) && /↓56/.test(badge), badge);

await panel.fill('#prompt', 'tiếp đi'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant').length >= 2 && document.querySelectorAll('.message.assistant')[1].textContent.includes('từ Claude.'), null, { timeout: 10000 });
const second = calls.filter((c) => c.path === '/v1/messages').at(-1);
ok('second turn alternates user, assistant, user', second.body.messages.map((m) => m.role).join(',') === 'user,assistant,user' && second.body.messages[1].content[0].text.includes('Xin chào từ Claude.'), second.body.messages.map((m) => m.role).join(','));

const pick = async (picker, text) => { await panel.click(`${picker} .dd-trigger`);  await panel.waitForSelector('.dd-pop:popover-open .dd-opt'); await panel.locator(".dd-pop:popover-open .dd-opt").filter({ has: panel.locator(".dd-opt-label", { hasText: new RegExp(`^${text}$`) }) }).click(); await panel.waitForTimeout(300); };
await pick('#model-picker', 'claude-opus-5-5');
const barEffort = await panel.$eval('#effort-picker', (e) => ({ hidden: e.hidden, value: e.value }));
ok('chat bar shows effort for an Anthropic model, starting at the task effort', !barEffort.hidden && barEffort.value === 'high', JSON.stringify(barEffort));
await panel.click('#effort-picker .dd-trigger'); await panel.waitForSelector('.dd-pop:popover-open .dd-opt');
const barEfforts = await panel.$$eval('.dd-pop:popover-open .dd-opt', (os) => os.map((o) => o.textContent.trim()));
await panel.click('.dd-pop:popover-open .dd-opt:has-text("Max")'); await panel.waitForTimeout(300);
await panel.fill('#prompt', 'nghĩ kỹ'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant').length >= 3, null, { timeout: 10000 });
ok('bar effort list follows the model and Max goes out', barEfforts.join(',') === 'Low,Medium,High,XHigh,Max' && calls.filter((c) => c.path === '/v1/messages').at(-1).body.output_config?.effort === 'max', barEfforts.join(','));
await pick('#model-picker', 'claude-old');
const oldEffort = await panel.$eval('#effort-picker', (e) => e.hidden);
await panel.fill('#prompt', 'model cũ'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant').length >= 4, null, { timeout: 10000 });
const old = calls.filter((c) => c.path === '/v1/messages').at(-1).body;
ok('model without effort hides the picker, sends no output_config and caps max_tokens at its own limit', oldEffort && !old.output_config && old.max_tokens === 8192 && old.model === 'claude-old', JSON.stringify({ oldEffort, o: old.output_config, m: old.max_tokens }));
await pick('#model-picker', 'm-a');
const dsEffort = await panel.$eval('#effort-picker', (e) => e.hidden);
await panel.fill('#prompt', 'deepseek'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant').length >= 5, null, { timeout: 10000 });
const dsBody = chats().at(-1)?.json ?? {};
ok('OpenAI-compatible model hides effort and its request carries no output_config or max_tokens', dsEffort && dsBody.model === 'm-a' && !('output_config' in dsBody) && !('max_tokens' in dsBody), JSON.stringify(Object.keys(dsBody)));
await pick('#model-picker', 'Tự động');
await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'an', enabled: true }, { id: 'ds', enabled: false }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }] }));
await panel.waitForTimeout(300);
await sw.evaluate(() => chrome.storage.local.remove('taskModels'));
await panel.waitForTimeout(300);
await panel.fill('#prompt', 'mặc định'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant').length >= 6, null, { timeout: 10000 });
const fallbackEffort = calls.filter((c) => c.path === '/v1/messages').at(-1).body.output_config?.effort;
ok('untouched effort follows the chat task preset (low), not a fixed medium', fallbackEffort === 'low', String(fallbackEffort));

mode = 'refusal';
await panel.fill('#prompt', 'câu bị từ chối'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.error', { timeout: 10000 });
const refusal = await panel.$eval('.message.error:last-child .error-text', (e) => e.textContent);
ok('refusal shows a clear error card', refusal.includes('từ chối'), refusal);

mode = 'unauthorized';
await panel.fill('#prompt', 'sai key'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.error:last-child .error-text')?.textContent.includes('401'), null, { timeout: 10000 }).catch(() => {});
const auth = await panel.$eval('.message.error:last-child .error-text', (e) => e.textContent);
ok('401 shows the provider message', auth.includes('401') && auth.includes('invalid x-api-key'), auth);
await context.close(); server.close();
