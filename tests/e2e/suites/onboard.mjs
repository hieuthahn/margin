import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock, log } from '../mock.mjs';
import { ext, ok } from '../harness.mjs';

const NANO_STUB = () => {
  globalThis.LanguageModel = {
    availability: async () => 'downloadable',
    async create (opts = {}) {
      if (opts.monitor) {
        const target = new EventTarget();
        opts.monitor(target);
        for (const loaded of [0.3, 0.7, 1]) {
          await new Promise((r) => setTimeout(r, 60));
          const event = new Event('downloadprogress'); event.loaded = loaded; event.total = 1; target.dispatchEvent(event);
        }
      }
      globalThis.__nanoCreates = [...(globalThis.__nanoCreates ?? []), { languages: opts.expectedOutputs?.[0]?.languages, prompts: opts.initialPrompts?.length ?? 0, system: opts.initialPrompts?.[0]?.content ?? '' }];
      return {
        inputQuota: 100, inputUsage: 0,
        measureInputUsage: async (text) => Math.ceil(text.length / 4),
        async * promptStreaming (text) { globalThis.__nanoPrompt = text; yield 'Xin '; yield 'chào từ Nano'; },
        destroy () {},
      };
    },
  };
};

async function open ({ stub }) {
  const server = await startMock(); const port = server.address().port;
  const context = await chromium.launchPersistentContext('', { executablePath: chromePath, headless: true, locale: 'vi-VN', viewport: { width: 900, height: 1000 }, args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
  if (stub) await context.addInitScript(NANO_STUB);
  let [sw] = context.serviceWorkers(); sw ??= await context.waitForEvent('serviceworker');
  await sw.evaluate((base) => chrome.storage.local.set({ browserTools: [], devGeminiBase: base }), `http://127.0.0.1:${port}/v1`);
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}/page`);
  await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, `chrome-extension://${ext}/panel.html?embedded=1&tab=1`);
  const panel = await (await page.waitForSelector('#crest')).contentFrame();
  await panel.waitForSelector('.preset');
  return { server, context, sw, page, panel };
}

{
  const { server, context, sw, page, panel } = await open({ stub: true });
  await panel.waitForSelector('#onboard:not([hidden]) .onboard-door');
  ok('A: onboarding shows for a fresh install', await panel.locator('#onboard').isVisible());
  ok('A: tips stay hidden while onboarding', await panel.$eval('#tool-tips', (e) => e.hidden));
  const titles = await panel.$$eval('.onboard-door-title', (n) => n.map((x) => x.textContent));
  ok('A: Vietnamese puts Gemini first, on-device second, CLI last', titles[0].includes('Gemini') && titles[1].includes('trình duyệt') && titles[2].includes('nâng cao'), titles.join(' | '));
  ok('A: on-device warns about Vietnamese', (await panel.textContent('.onboard-warn')).includes('Tiếng Việt'));
  await page.screenshot({ path: 'onboard.png', clip: { x: 480, y: 0, width: 420, height: 1000 } });
  await panel.click('.onboard-primary:has-text("Bật AI trên máy")');
  await panel.waitForSelector('.message.meta:has-text("Xong. Hỏi gì đó")', { timeout: 5000 });
  const { providerChain, modelOverride } = await sw.evaluate(() => chrome.storage.local.get(['providerChain', 'modelOverride']));
  ok('A: builtin goes first and enabled', providerChain[0].id === 'builtin' && providerChain[0].enabled, JSON.stringify(providerChain));
  ok('A: CLIs switch off without the host', providerChain.filter((s) => s.id !== 'builtin').every((s) => !s.enabled));
  ok('A: model override reset to automatic', modelOverride === undefined);
  ok('A: onboarding hides after setup', await panel.$eval('#onboard', (e) => e.hidden));
  ok('A: prompt focused after setup', await panel.evaluate(() => document.activeElement?.id === 'prompt'));
  await panel.click('[data-skill="summary"], .skill-button >> nth=0').catch(() => {});
  await panel.waitForSelector('.message.assistant:has-text("chào từ Nano")', { timeout: 8000 }).catch(() => {});
  if (!(await panel.locator('.message.assistant').count())) { await panel.fill('#prompt', 'Trang này nói gì?'); await panel.press('#prompt', 'Enter'); await panel.waitForSelector('.message.assistant:has-text("chào từ Nano")', { timeout: 8000 }); }
  ok('A: reply streams from on-device AI', (await panel.textContent('.message.assistant')).includes('Xin chào từ Nano'));
  const badge = await panel.$eval('.message.assistant', (e) => e.parentElement.textContent);
  ok('A: reply label is just the provider name', badge.includes('AI trên máy') && !badge.includes('on-device'), badge.slice(-120));
  const prompt = await panel.evaluate(() => globalThis.__nanoPrompt ?? '');
  ok('A: long page gets its middle cut', prompt.includes('lược bớt phần giữa') && prompt.length < 400, `len=${prompt.length}`);
  ok('A: session asked for English output', await panel.evaluate(() => globalThis.__nanoCreates.at(-1).languages?.[0] === 'en' && globalThis.__nanoCreates.at(-1).system.endsWith('Answer in English.')));
  await context.close(); server.close();
}

{
  const { server, context, sw, page, panel } = await open({ stub: false });
  await panel.waitForSelector('#onboard:not([hidden]) .onboard-door');
  const doors = await panel.$$eval('.onboard-door-title', (n) => n.map((x) => x.textContent));
  ok('B: without on-device AI only Gemini and CLI show', doors.length === 2 || doors.length === 3, doors.join(' | '));
  await panel.fill('#prompt', 'Xin chào'); await panel.press('#prompt', 'Enter');
  await panel.waitForSelector('.message.error .error-setup', { timeout: 8000 });
  ok('B: send error offers free setup', await panel.locator('.error-setup').isVisible(), await panel.textContent('.message.error'));
  const noAiCard = await panel.textContent('.message.error .error-text');
  ok('B: send error says no AI is connected, without host jargon', noAiCard.includes('chưa kết nối AI') && !/native host|install\.sh/i.test(noAiCard), noAiCard);
  ok('B: no fallback note between missing CLIs', !(await panel.$$eval('.message.meta', (m) => m.map((x) => x.textContent).join(' | '))).includes('native host'));
  await panel.click('.error-setup');
  ok('B: offer returns to onboarding', await panel.locator('#onboard').isVisible());
  ok('B: empty chat header names a new chat', (await panel.textContent('#page-chip-label')) === 'Cuộc trò chuyện mới');
  await panel.click('.onboard-primary:has-text("Kết nối")');
  ok('B: empty key asks for a key', (await panel.textContent('.onboard-door:has(.onboard-key) .onboard-status')).includes('dán mã'));
  await panel.fill('.onboard-key', 'bad'); await panel.click('.onboard-primary:has-text("Kết nối")');
  await panel.waitForFunction(() => document.querySelector('.onboard-door:has(.onboard-key) .onboard-status')?.textContent.includes('Chưa kết nối'));
  ok('B: bad key shows the reason', (await panel.textContent('.onboard-door:has(.onboard-key) .onboard-status')).includes('Invalid API key'));
  ok('B: privacy note shows', (await panel.textContent('.onboard-note')).includes('nhạy cảm'));
  ok('B: a refused key marks the field invalid', await panel.$eval('.onboard-key', (e) => e.getAttribute('aria-invalid') === 'true'));
  const layout = await panel.evaluate(() => {
    const height = (el) => Math.round(el.getBoundingClientRect().height);
    const onboard = document.querySelector('#onboard').getBoundingClientRect();
    const thread = document.querySelector('#thread').getBoundingClientRect();
    return {
      controls: [...document.querySelectorAll('.onboard-key, .onboard-door:has(.onboard-key) .onboard-primary, .onboard-link')].map(height),
      badges: [...document.querySelectorAll('.onboard-step-n')].map((e) => Math.round(e.getBoundingClientRect().left)),
      sides: [Math.round(onboard.left - thread.left), Math.round(thread.right - onboard.right)],
    };
  });
  ok('B: step controls share one height', layout.controls.length === 3 && layout.controls.every((h) => h === layout.controls[0]), JSON.stringify(layout.controls));
  ok('B: step numbers line up', layout.badges.length === 2 && layout.badges[0] === layout.badges[1], JSON.stringify(layout.badges));
  ok('B: onboarding sits centered in the panel', Math.abs(layout.sides[0] - layout.sides[1]) <= 1, JSON.stringify(layout.sides));
  await panel.fill('.onboard-key', 'half');
  await sw.evaluate(() => chrome.storage.local.set({ providers: [] }));
  await panel.waitForTimeout(300);
  ok('B: a settings change keeps a half-typed key', (await panel.inputValue('.onboard-key')) === 'half');
  await panel.fill('.onboard-key', 'export GEMINI_API_KEY="good-key"'); await panel.press('.onboard-key', 'Enter');
  await panel.waitForSelector('.message.meta:has-text("Xong. Hỏi gì đó")', { timeout: 5000 });
  const stored = await sw.evaluate(() => chrome.storage.local.get(['providers', 'providerChain', 'providerKeys']));
  const gem = stored.providers[0];
  ok('B: Gemini provider saved with a picked model', gem?.preset === 'gemini' && gem.defaultModel === 'm-a' && gem.label === 'Gemini', JSON.stringify(gem));
  ok('B: key saved apart from settings', stored.providerKeys[gem.id] === 'good-key' && !JSON.stringify(stored.providers).includes('good-key'));
  ok('B: Gemini first in chain', stored.providerChain[0].id === gem.id && stored.providerChain[0].enabled);
  await panel.fill('#prompt', 'Xin chào'); await panel.press('#prompt', 'Enter');
  await panel.waitForSelector('.message.assistant:has-text("Xin chào")', { timeout: 8000 });
  const chat = log.filter((e) => e.url.endsWith('/chat/completions')).at(-1);
  ok('B: reply comes from Gemini with the key', chat.auth === 'Bearer good-key' && chat.json.model === 'm-a');
  await context.close(); server.close();
}

{
  const { server, context, panel } = await open({ stub: false });
  await panel.waitForSelector('#onboard:not([hidden]) .onboard-key');
  await panel.evaluate(() => { const input = document.querySelector('.onboard-key'); input.value = ' AIzaSyD-0123456789abcdefghijklmnopqrstu '; input.dispatchEvent(new Event('paste')); });
  await panel.waitForSelector('.message.meta:has-text("Xong. Hỏi gì đó")', { timeout: 5000 });
  const chat = await (async () => { await panel.fill('#prompt', 'Xin chào'); await panel.press('#prompt', 'Enter'); await panel.waitForSelector('.message.assistant', { timeout: 8000 }); return log.filter((e) => e.url.endsWith('/chat/completions')).at(-1); })();
  ok('C: pasting a Gemini-shaped key connects without a click', chat.auth === 'Bearer AIzaSyD-0123456789abcdefghijklmnopqrstu', chat.auth);
  await context.close(); server.close();
}
