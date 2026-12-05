import { readFile } from 'node:fs/promises';
import { chromium, chromePath, allSitesDir, fixturesDir } from '../paths.mjs';
import { startMock, log } from '../mock.mjs';
import { panelUrl, showAllSkills } from '../harness.mjs';
const dir = fixturesDir;
const server = await startMock();
const port = server.address().port;
const base = `http://127.0.0.1:${port}/v1`;
const ext = 'ddagmfenmpnjdoaaanejonjeafdoflka';
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true, locale: 'vi-VN', acceptDownloads: true,
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
const store = (v) => sw.evaluate((v) => chrome.storage.local.set(v), v);
const read = () => sw.evaluate(() => chrome.storage.local.get(null));
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const lastUser = () => { const req = log.filter((e) => e.url.endsWith('/chat/completions')).at(-1); const msgs = req?.json.messages ?? []; return { system: msgs[0]?.content ?? '', user: JSON.stringify(msgs.at(-1)?.content ?? '') }; };

await store({ providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: [] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' } });

const opt = await context.newPage();
opt.on('dialog', (d) => d.accept());
await opt.goto(`chrome-extension://${ext}/options.html#skills`);
await opt.waitForSelector('.skill');
const names = () => opt.$$eval('.skill .provider-name strong', (s) => s.map((x) => x.textContent));
const builtins = (await names()).length;
ok('built-ins listed', (await names()).slice(0, 4).join() === 'Tóm tắt,Yêu cầu khách hàng,Hệ thống thiết kế,Chia việc' && builtins === 18, (await names()).join());

await opt.click('#add-skill');
const customId = await opt.locator('.skill').last().getAttribute('data-id');
const custom = opt.locator(`.skill[data-id="${customId}"]`);
await custom.locator('[data-skill-field=label]').fill('Rủi ro');
await custom.locator('[data-skill-field=slash]').fill('Rủi ro');
await custom.locator('[data-skill-field=instruction]').fill('LIST RISKS NOW');
ok('slash normalized', (await custom.locator('.provider-name span').textContent()).startsWith('/rui-ro'), await custom.locator('.provider-name span').textContent());

await opt.setInputFiles('#skill-file', [`${dir}/risk-SKILL.md`, `${dir}/extract_wisdom/system.md`]);
await opt.waitForFunction((count) => document.querySelectorAll('.skill').length === count, builtins + 3);
ok('imports added', (await names()).slice(builtins + 1).join() === 'Soát bảo mật,fabric pattern', (await names()).join());
const fabricText = await opt.locator('.skill').last().locator('[data-skill-field=instruction]').inputValue();
ok('fabric INPUT stripped, editor open', fabricText.includes('FABRIC BODY') && !fabricText.includes('INPUT:') && await opt.locator('.skill').last().locator('.skill-body').isVisible());
ok('imported shown before save', (await opt.textContent('#status')).includes('Đọc từng hướng dẫn'), await opt.textContent('#status'));

const summary = opt.locator('.skill[data-id="summary"]');
await summary.locator('[data-skill-action=edit]').click();
await summary.locator('[data-skill-field=instruction]').fill('EDITED SUMMARY');
ok('restore enabled after edit', !(await summary.locator('[data-skill-action=restore]').isDisabled()));
await summary.locator('[data-skill-action=restore]').click();
ok('restore brings default back', (await opt.locator('.skill[data-id="summary"]').locator('[data-skill-field=instruction]').inputValue()).startsWith('Summarize this material for a reader'));
await opt.locator('.skill[data-id="requirements"]').locator('[data-skill-field=enabled]').uncheck();

await custom.locator('[data-skill-field=slash]').fill('summary');
await opt.click('.save');
ok('duplicate slash blocked', (await opt.textContent('#status')).includes('/summary'), await opt.textContent('#status'));
await custom.locator('[data-skill-field=slash]').fill('rui-ro');
await opt.click('.save');
await opt.waitForFunction(() => document.querySelector('#status').textContent === 'Đã lưu.', null, { timeout: 4000 }).catch(async () => console.log('STATUS', await opt.textContent('#status')));
const saved = (await read()).skills;
ok('built-ins stored as overrides', Object.keys(saved[0]).sort().join() === 'enabled,id,source' && saved[0].id === 'summary' && saved[1].enabled === false, JSON.stringify(saved.slice(0, 2)));
ok('custom stored', saved.some((s) => s.slash === 'rui-ro' && s.instruction === 'LIST RISKS NOW' && s.source === 'user'));

const download = opt.waitForEvent('download');
await opt.click('#export-skills');
const file = await (await download).path();
const exported = JSON.parse(await readFile(file, 'utf8'));
ok('export format', exported.format === 'margin-skills' && exported.skills.length === 3 && !JSON.stringify(exported).includes('"k"') && !('providers' in exported), exported.skills.map((s) => s.id).join());

const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await (await page.waitForSelector('#crest')).contentFrame());
await panel.waitForSelector('.preset');
await showAllSkills(panel);
const buttons = () => panel.evaluate(() => [...document.querySelectorAll('#presets .preset, .preset-section[aria-label="Của bạn"] .preset-label')].map((x) => x.textContent));
ok('panel buttons follow skills', (await buttons()).join() === 'Tóm tắt,Rủi ro,Soát bảo mật,fabric pattern', (await buttons()).join());

await panel.click('.preset-tray .preset-run:has-text("Rủi ro")');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 1, null, { timeout: 15000 });
let sent = lastUser();
ok('skill instruction in user turn only', sent.user.includes('LIST RISKS NOW') && sent.user.includes('page_content') && !sent.system.includes('LIST RISKS'));

await panel.fill('#prompt', '/so');
await panel.locator('#prompt').dispatchEvent('input');
await panel.waitForSelector('#slash-menu:not([hidden]) .dd-opt');
const menu = await panel.$$eval('#slash-menu .dd-opt', (o) => o.map((x) => x.textContent));
ok('slash menu finds skills by label', menu.includes('/ux-auditSoát UX') && menu.includes('/security-reviewSoát bảo mật'), menu.join());
await panel.locator('#slash-menu .dd-opt', { hasText: '/security-review' }).click();
ok('picking a command fills it', (await panel.textContent('#prompt')) === '/security-review ');
await panel.type('#prompt', 'tập trung XSS');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 1 && document.querySelector('.message.user').textContent.includes('XSS'), null, { timeout: 15000 });
sent = lastUser();
ok('slash runs skill with note', sent.user.includes('SKILLMD BODY') && sent.user.includes('Extra request from the user: tập trung XSS'), sent.user.slice(-120));

await panel.fill('#prompt', '/khongco cau hoi');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(1500);
ok('unknown slash is a normal question', lastUser().user.includes('/khongco cau hoi') && !lastUser().user.includes('SKILLMD'));

await opt.bringToFront();
await opt.locator('.skill', { hasText: 'fabric pattern' }).locator('[data-skill-field=enabled]').uncheck();
await opt.click('.save');
await showAllSkills(panel);
await panel.waitForFunction(() => document.querySelector('.preset-tray .preset-run') && ![...document.querySelectorAll('.preset-tray .preset-label')].some((b) => b.textContent === 'fabric pattern'), null, { timeout: 5000 }).then(() => ok('panel updates live on save', true), () => ok('panel updates live on save', false));
await panel.press('.preset-search', 'Escape');
await opt.setViewportSize({ width: 760, height: 1300 });
await opt.locator('.skill', { hasText: 'Rủi ro' }).locator('[data-skill-action=edit]').click();
await opt.locator('#skills').screenshot({ path: `options-skills.png` });
await panel.fill('#prompt', '/'); await panel.locator('#prompt').dispatchEvent('input');
await page.bringToFront(); await page.locator('#crest').screenshot({ path: `slash.png` });
await context.close(); server.close();
