import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port } = await setup();
await page.goto(`http://127.0.0.1:${port}/fullpage`);
await page.waitForTimeout(400);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');
const useModel = (model) => sw.evaluate((name) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((provider) => ({ ...provider, defaultModel: name, models: [name] })) })), model);
let delays = [];
await page.route('**/v1/chat/completions', async (route) => {
  const delay = delays.shift() ?? 0;
  await new Promise((resolve) => setTimeout(resolve, delay));
  await route.continue();
});
const ask = async (text) => {
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
};

await useModel('attachpdf');
delays = [2500, 2000];
await ask('Đọc đặc tả giúp tôi');
await panel.waitForSelector('.reply-pending .activity', { timeout: 8000 });
await panel.waitForTimeout(700);
const waiting = await panel.evaluate(() => {
  const root = document.querySelector('.reply-pending');
  const label = root.querySelector('.activity');
  const status = root.querySelector('[role="status"]');

  return {
    rays: root.querySelectorAll('.thinking-spinner line').length,
    label: label.textContent,
    status: status?.getAttribute('aria-live'),
    visible: Number(getComputedStyle(root.querySelector('.thinking-pill')).opacity),
    titled: label.title === label.textContent,
    ellipsis: getComputedStyle(label).textOverflow,
  };
});
ok('the waiting pill shows an eight-ray spinner', waiting.rays === 8, JSON.stringify(waiting));
ok('its label names the provider and model it waits on', waiting.label.startsWith('DeepSeek · attachpdf'), waiting.label);
ok('the label is a polite live status', waiting.status === 'polite');
ok('the pill is visible once the wait passes the flash threshold', waiting.visible > 0.9, String(waiting.visible));
ok('a long label ends in an ellipsis and keeps the full text as a title', waiting.ellipsis === 'ellipsis' && waiting.titled);

await panel.waitForFunction(() => document.querySelector('.reply-pending .activity')?.textContent.includes('spec-FILE-ALPHA.pdf'), null, { timeout: 10000 });
ok('a running tool call rolls onto the pill label', (await panel.textContent('.reply-pending .activity')).startsWith('Đang đọc spec-FILE-ALPHA.pdf'));
ok('the running step is not repeated in the trail below', (await panel.$$('.thinking-steps li')).length === 0);
ok('every outgoing label copy is hidden from screen readers', await panel.$$eval('.thinking-label-out', (labels) => labels.every((label) => label.getAttribute('aria-hidden') === 'true')));

await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
const done = await panel.evaluate(() => {
  const root = document.querySelector('.message.assistant .reply-pending');
  const toggle = root?.querySelector('.thinking-toggle');

  return {
    done: root?.hasAttribute('data-done'),
    check: Boolean(root?.querySelector('.thinking-check')),
    text: toggle?.textContent ?? '',
    expanded: toggle?.getAttribute('aria-expanded'),
    listHidden: root?.querySelector('.thinking-steps')?.hidden,
    beforeAnswer: Boolean(root && root.compareDocumentPosition(root.parentElement.querySelector('.reply-actions')) & Node.DOCUMENT_POSITION_FOLLOWING),
    doneStep: root?.querySelector('.thinking-steps li')?.textContent ?? '',
  };
});
ok('the finished turn keeps a done summary with a check above the answer', done.done && done.check && done.beforeAnswer, JSON.stringify(done));
ok('the summary says how long it worked and how many steps it took', /Đã làm trong \d+ giây · 1 bước/.test(done.text), done.text);
ok('the trail folds away behind the summary', done.expanded === 'false' && done.listHidden === true);
ok('a finished step reads in the past tense', done.doneStep.includes('Đã đọc') && done.doneStep.includes('spec-FILE-ALPHA.pdf'), done.doneStep);
await panel.click('.thinking-toggle');
const fit = await panel.evaluate(() => {
  const label = document.querySelector('.thinking-toggle .activity');
  const range = document.createRange();
  range.selectNodeContents(label);

  return { box: label.parentElement.getBoundingClientRect().width, text: range.getBoundingClientRect().width };
});
ok('the summary pill hugs its shorter label', fit.box - fit.text <= 3, JSON.stringify(fit));
ok('the summary button unfolds the trail', await panel.getAttribute('.thinking-toggle', 'aria-expanded') === 'true' && !(await panel.$eval('.thinking-steps', (list) => list.hidden)));

await useModel('attachtalk');
await ask('Đọc đặc tả rồi nói');
await panel.waitForFunction(() => /câu \d+/.test(document.querySelector('.message.assistant')?.textContent ?? '') && document.body.classList.contains('busy'), null, { timeout: 15000 });
const talking = await panel.evaluate(() => {
  const root = document.querySelector('.message.assistant .reply-pending');

  return { done: root?.hasAttribute('data-done'), toggle: Boolean(root?.querySelector('.thinking-toggle')), elapsed: root?.querySelector('.thinking-elapsed')?.textContent ?? '' };
});
ok('a tool call after some text closes the pill again once the answer resumes', talking.done && talking.toggle && !talking.elapsed, JSON.stringify(talking));
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });

await useModel('m-a');
await ask('Chào bạn');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 1 && !document.body.classList.contains('busy'), null, { timeout: 15000 });
ok('a quick answer without steps leaves no waiting summary behind', !(await panel.$('.message.assistant .reply-pending')));

await context.close();
server.close();
