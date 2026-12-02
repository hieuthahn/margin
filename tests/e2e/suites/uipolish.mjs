import { mkdir } from 'node:fs/promises';
import { chromium, chromePath, allSitesDir } from '../paths.mjs';
import { startMock } from '../mock.mjs';
import { ext, ok, panelUrl, showPane } from '../harness.mjs';
import { textContrast } from '../contrast.mjs';

const shotsDir = process.env.MARGIN_SHOTS_DIR || '';
if (shotsDir) {
  await mkdir(shotsDir, { recursive: true });
}

const server = await startMock();
const port = server.address().port;
const base = `http://127.0.0.1:${port}/v1`;
const context = await chromium.launchPersistentContext('', {
  executablePath: chromePath,
  headless: true,
  locale: 'vi-VN',
  viewport: { width: 900, height: 900 },
  args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
let [sw] = context.serviceWorkers();
sw ??= await context.waitForEvent('serviceworker');
await sw.evaluate((geminiBase) => chrome.storage.local.set({ browserTools: [], devGeminiBase: geminiBase }), base);

const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page`);
await page.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('#onboard:not([hidden]) .onboard-key');
await panel.waitForTimeout(250);

const locked = await panel.evaluate(() => {
  const presets = document.getElementById('presets');
  const composer = document.getElementById('composer');
  const prompt = document.getElementById('prompt');
  const send = document.getElementById('send');
  const onboard = document.getElementById('onboard');
  const buttons = [...presets.querySelectorAll('.preset, .preset-group')];

  return {
    presetsInert: presets.inert && presets.classList.contains('is-inert'),
    allPresetsDisabled: buttons.length > 0 && buttons.every((button) => button.disabled),
    composerInert: composer.inert,
    composerFocused: composer.matches(':focus-within'),
    promptEditable: prompt.getAttribute('contenteditable'),
    sendDisabled: send.disabled,
    focusInOnboard: onboard.contains(document.activeElement),
  };
});
ok('onboarding disables presets and makes them inert', locked.presetsInert && locked.allPresetsDisabled, JSON.stringify(locked));
ok('onboarding disables composer and send without focus ring', locked.composerInert && !locked.composerFocused && locked.promptEditable === 'false' && locked.sendDisabled, JSON.stringify(locked));
ok('onboarding card holds focus priority', locked.focusInOnboard, JSON.stringify(locked));

for (const scheme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: scheme });
  await panel.waitForTimeout(150);
  const stepBadges = await textContrast(panel, '.onboard-step-n');
  const [placeholder] = await textContrast(panel, '.onboard-key', '::placeholder');
  ok(`${scheme}: onboard step badges reach 4.5:1`, stepBadges.length > 0 && stepBadges.every((item) => item.ratio >= 4.5), JSON.stringify(stepBadges));
  ok(`${scheme}: onboard key placeholder reaches 4.5:1`, placeholder?.ratio >= 4.5, JSON.stringify(placeholder));
  if (shotsDir) {
    await page.locator('#crest').screenshot({ path: `${shotsDir}/${scheme}-onboarding.png` });
  }
}
await page.emulateMedia({ colorScheme: 'light' });

const onboardSizes = await panel.evaluate(() => ({
  step: parseFloat(getComputedStyle(document.querySelector('.onboard-step-n')).fontSize),
  note: parseFloat(getComputedStyle(document.querySelector('.onboard-note')).fontSize),
}));
ok('onboarding step badge and note are at least 12px', onboardSizes.step >= 12 && onboardSizes.note >= 12, JSON.stringify(onboardSizes));

await panel.fill('.onboard-key', 'good-key');
await panel.click('.onboard-primary:has-text("Kết nối")');
await panel.waitForSelector('.message.meta:has-text("Xong. Hỏi gì đó")', { timeout: 6000 });

const unlocked = await panel.evaluate(() => {
  const presets = document.getElementById('presets');
  const composer = document.getElementById('composer');
  const prompt = document.getElementById('prompt');
  const buttons = [...presets.querySelectorAll('.preset, .preset-group')];

  return {
    onboardHidden: document.getElementById('onboard').hidden,
    presetsActive: !presets.inert && buttons.length > 0 && buttons.every((button) => !button.disabled),
    composerActive: !composer.inert && prompt.getAttribute('contenteditable') === 'true',
    promptFocused: document.activeElement?.id === 'prompt',
  };
});
ok('connect unlocks presets and composer without reload', unlocked.onboardHidden && unlocked.presetsActive && unlocked.composerActive && unlocked.promptFocused, JSON.stringify(unlocked));

await panel.fill('#prompt', 'Kiểm tra nút gửi');
ok('typing after connect enables send', await panel.$eval('#send', (button) => !button.disabled));
await panel.fill('#prompt', '');

await sw.evaluate(() => chrome.storage.local.set({ role: ['developer', 'analyst', 'designer', 'freelancer'] }));
await panel.click('#new-chat');
await panel.waitForSelector('.preset-group[data-group="freelance"]');
await panel.waitForTimeout(200);

for (const scheme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: scheme });
  await panel.waitForTimeout(150);
  const counts = await textContrast(panel, '.preset-count');
  ok(`${scheme}: preset count badges reach 4.5:1`, counts.length > 0 && counts.every((item) => item.ratio >= 4.5), JSON.stringify(counts));
  const setLabels = await textContrast(panel, '.preset-group:not([aria-expanded="true"]) > span:first-child');
  ok(`${scheme}: closed set labels on their filled chip reach 4.5:1`, setLabels.length > 0 && setLabels.every((item) => item.ratio >= 4.5), JSON.stringify(setLabels));
  if (shotsDir) {
    await page.locator('#crest').screenshot({ path: `${shotsDir}/${scheme}-empty.png` });
  }
}
await page.emulateMedia({ colorScheme: 'light' });

const designLabel = await panel.textContent('.preset[data-preset="design"]');
const requirementsLabel = await panel.textContent('.preset[data-preset="requirements"]');
const freelanceGroup = await panel.textContent('.preset-group[data-group="freelance"] span:first-child');
await panel.click('.preset-group[data-group="dev"]');
await panel.waitForSelector('.preset-run[data-preset="review"]');
const reviewLabel = await panel.textContent('.preset-run[data-preset="review"]');
const cheatsheetLabel = await panel.textContent('.preset-run[data-preset="cheatsheet"]');
await panel.click('.preset-group[data-group="design"]');
await panel.waitForSelector('.preset-run[data-preset="uxaudit"]');
const uxAuditLabel = await panel.textContent('.preset-run[data-preset="uxaudit"]');
await panel.press('.preset-group[data-group="design"]', 'Escape');
await panel.waitForTimeout(300);

ok('vi skill and set labels are Vietnamese', designLabel === 'Hệ thống thiết kế' && requirementsLabel === 'Yêu cầu khách hàng' && reviewLabel === 'Xem xét PR' && cheatsheetLabel === 'Tra cứu nhanh API' && uxAuditLabel === 'Soát UX' && freelanceGroup === 'Làm tự do', JSON.stringify({ designLabel, requirementsLabel, reviewLabel, cheatsheetLabel, uxAuditLabel, freelanceGroup }));

await panel.click('.preset[data-preset="summary"]');
await panel.waitForFunction(() => !document.body.classList.contains('busy') && document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
await panel.waitForTimeout(200);

const afterAnswer = await panel.evaluate(() => {
  const pins = [...document.querySelectorAll('.preset')];
  const visible = pins.filter((button) => {
    const box = button.getBoundingClientRect();

    return box.width > 0 && box.height > 0 && !button.disabled;
  });
  const replyProviderSize = parseFloat(getComputedStyle(document.querySelector('.reply-provider')).fontSize);

  return { visibleCount: visible.length, replyProviderSize };
});
ok('pinned skills stay visible and clickable after an answer', afterAnswer.visibleCount >= 4, JSON.stringify(afterAnswer));
ok('reply provider text is at least 12px', afterAnswer.replyProviderSize >= 12, JSON.stringify(afterAnswer));

if (shotsDir) {
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await panel.waitForTimeout(150);
    await page.locator('#crest').screenshot({ path: `${shotsDir}/${scheme}-answer.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

await panel.click('.preset[data-preset="tasks"]');
await panel.waitForFunction(() => !document.body.classList.contains('busy') && document.querySelector('.message.user')?.textContent.includes('Chia việc') && document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
ok('clicking a skill after an answer runs it in one click', true);

await sw.evaluate(async () => {
  const { providers = [] } = await chrome.storage.local.get('providers');
  const apiSteps = providers.map((provider) => ({ id: provider.id, enabled: true }));
  await chrome.storage.local.set({
    providerChain: [{ id: 'chatgpt', enabled: true }, { id: 'claude', enabled: true }, ...apiSteps, { id: 'builtin', enabled: true }],
    cliModels: {
      chatgpt: [{ id: 'gpt-6-luna', displayName: 'GPT-6 Luna', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' }],
      claude: [{ id: 'sonnet', displayName: 'Sonnet', efforts: ['low', 'medium', 'high', 'xhigh'] }],
      fetchedAt: Date.now(),
    },
  });
});
const opt = await context.newPage();
await opt.setViewportSize({ width: 420, height: 900 });

const checkOverflow = async (label) => {
  const result = await opt.evaluate(() => {
    const overflows = [];
    for (const card of document.querySelectorAll('.task')) {
      const cardRect = card.getBoundingClientRect();
      for (const node of card.querySelectorAll('*')) {
        if (node.closest('.dd-pop')) {
          continue;
        }
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') {
          continue;
        }
        const rect = node.getBoundingClientRect();
        if (rect.width > 0 && rect.right > cardRect.right + 1) {
          overflows.push({ task: card.dataset.task, className: node.className, right: Math.round(rect.right), cardRight: Math.round(cardRect.right) });
        }
      }
    }

    return { overflows, pageOverflow: document.documentElement.scrollWidth > window.innerWidth };
  });
  ok(`${label}: no task-card descendant exceeds card right edge at 420px`, result.overflows.length === 0 && !result.pageOverflow, JSON.stringify(result));
};

await opt.goto(`chrome-extension://${ext}/options.html#tasks`);
await opt.waitForSelector('.settings-nav a span:not(:empty)');
const navLabels = await opt.$$eval('.settings-nav a span', (spans) => spans.map((span) => span.textContent.trim()));
ok('vi Settings tabs are all Vietnamese', navLabels.join('|') === 'Chung|Dịch vụ AI|Mô hình|Kỹ năng|Công cụ', navLabels.join('|'));
await opt.waitForSelector('.task[data-task="requirements"]');
for (const scheme of ['light', 'dark']) {
  await opt.emulateMedia({ colorScheme: scheme });
  await opt.waitForTimeout(150);
  await checkOverflow(`vi ${scheme}`);
  if (shotsDir) {
    await opt.screenshot({ path: `${shotsDir}/${scheme}-settings-models-420.png` });
  }
}
await opt.emulateMedia({ colorScheme: 'light' });

const viModels = await opt.evaluate(() => ({
  reqTitle: document.querySelector('.task[data-task="requirements"] .task-head strong')?.textContent,
  reqUsed: document.querySelector('.task[data-task="requirements"] .task-used')?.textContent,
  reqTitleAttr: document.querySelector('.task[data-task="requirements"] .task-used')?.title,
  tagline: document.querySelector('.settings-head p')?.textContent,
}));
ok('vi Models requirements group uses its own label', viModels.reqTitle === 'Phân tích & lập trình' && viModels.reqUsed.includes('/tasks') && viModels.reqTitleAttr === viModels.reqUsed, JSON.stringify(viModels));
ok('vi Settings tagline avoids CLI/provider lead and mentions Gemini', !/^(CLI|Provider)/i.test(viModels.tagline) && viModels.tagline.includes('Gemini'), viModels.tagline);

await showPane(opt, 'general');
const viRoles = await opt.$$eval('#role .role-option span', (nodes) => nodes.map((node) => node.textContent));
ok('vi roles are Vietnamese', viRoles.join() === 'Lập trình viên,Phân tích nghiệp vụ,Nhà thiết kế,Làm tự do,Khác', viRoles.join());

await sw.evaluate(() => chrome.storage.local.set({ uiLanguage: 'en' }));
await opt.goto(`chrome-extension://${ext}/options.html#tasks`);
await opt.reload();
await opt.waitForSelector('.task[data-task="requirements"]');
for (const scheme of ['light', 'dark']) {
  await opt.emulateMedia({ colorScheme: scheme });
  await opt.waitForTimeout(150);
  await checkOverflow(`en ${scheme}`);
}
const enModels = await opt.evaluate(() => ({
  reqTitle: document.querySelector('.task[data-task="requirements"] .task-head strong')?.textContent,
  tagline: document.querySelector('.settings-head p')?.textContent,
}));
await showPane(opt, 'skills');
const enReqSkill = await opt.textContent('.skill[data-id="requirements"] .provider-name strong');
ok('en Models requirements group splits from Client requirements skill', enModels.reqTitle === 'Analysis & code' && enReqSkill === 'Client requirements', JSON.stringify({ enModels, enReqSkill }));
ok('en Settings tagline avoids CLI/provider lead and mentions Gemini', !/^(CLI|Provider)/i.test(enModels.tagline) && enModels.tagline.includes('Gemini'), enModels.tagline);

await context.close();
server.close();
