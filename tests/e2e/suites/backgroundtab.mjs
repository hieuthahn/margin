import { createServer } from 'node:http';
import { ext, log, ok } from '../harness.mjs';
import { startMock } from '../mock.mjs';
import { startRawChrome, within } from '../raw-chrome.mjs';
import { expandHiddenComments } from '../../../src/page-expand.js';

const HUNG = 'still waiting';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cards = (count) => Array.from({ length: count }, (_, i) => `<div style="height:300px"><div class="review-badge">Card ${i}</div></div>`).join('');
const tall = `<!doctype html><title>Tall</title>${'<div style="height:900px"><div class="review-preview" style="height:40px"></div></div>'.repeat(12)}<script>
  const observer = new IntersectionObserver((entries) => entries.filter((entry) => entry.isIntersecting).forEach(({ target }) => { target.textContent = 'LAZY'; }));
  document.querySelectorAll('.review-preview').forEach((region) => observer.observe(region));
</script>`;
const delaySecondFrame = () => {
  const draw = window.requestAnimationFrame.bind(window);
  let asked = 0;
  window.requestAnimationFrame = (callback) => {
    asked += 1;

    return asked === 2 ? setTimeout(draw, 1100, callback) : draw(callback);
  };
};
const pages = {
  '/regions': () => `<!doctype html><title>Regions</title>${cards(60)}`,
  '/lazy': () => `<!doctype html><title>Lazy</title><style>div{box-sizing:border-box}main{display:grid;grid-template-columns:repeat(4,1fr)}</style><main>${'<div style="height:260px"><div class="review-preview" style="height:40px"></div></div>'.repeat(60)}</main><script>
    const timers = new Map();
    const observer = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
      clearTimeout(timers.get(target));
      timers.set(target, isIntersecting && setTimeout(() => { target.textContent ||= 'LAZY'; }, 100));
    }));
    document.querySelectorAll('.review-preview').forEach((region) => observer.observe(region));
  </script>`,
  '/tall': () => tall,
  '/busy': () => `${tall}<script>
    const block = (times) => {
      const end = performance.now() + 550;
      while (performance.now() < end);
      if (times > 1) {
        setTimeout(block, 0, times - 1);
      }
    };
    addEventListener('scroll', () => requestAnimationFrame(() => setTimeout(block, 0, 4)), { once: true });
  </script>`,
  '/next': () => '<!doctype html><title>Next</title><p>Next page',
  '/frame-host': (port) => `<!doctype html><title>Frame host</title><div style="height:6000px">Long page</div><iframe src="http://localhost:${port}/regions" style="width:600px;height:300px"></iframe>`,
};
const web = createServer((req, res) => {
  res.writeHead(pages[req.url] ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(pages[req.url]?.(web.address().port) ?? '');
});
await new Promise((resolve) => { web.listen(0, resolve); });
const site = `http://127.0.0.1:${web.address().port}`;
const mock = await startMock();
const mockPort = mock.address().port;
const chrome = await startRawChrome();
const { attach, run } = chrome;

try {
  const sw = await attach((target) => target.type === 'service_worker' && target.url.includes(ext));
  for (let attempt = 0; attempt < 50 && !await run(sw, 'Boolean(globalThis.chrome?.scripting)'); attempt += 1) {
    await sleep(100);
  }
  const openTab = async (url, active) => {
    const id = await run(sw, `chrome.tabs.create({ url: ${JSON.stringify(url)}, active: ${active} }).then((tab) => tab.id)`);
    for (let attempt = 0; attempt < 100 && await run(sw, `chrome.tabs.get(${id}).then((tab) => tab.status)`) !== 'complete'; attempt += 1) {
      await sleep(100);
    }

    return { id, session: await attach((target) => target.type === 'page' && target.url === url) };
  };
  const show = (tab) => run(sw, `chrome.tabs.update(${tab.id}, { active: true }).then(() => null)`);
  const close = (tab) => run(sw, `chrome.tabs.remove(${tab.id})`);
  const scrolled = async (tab) => {
    for (let attempt = 0; attempt < 500 && await run(tab.session, 'scrollY') === 0; attempt += 1) {
      await sleep(10);
    }
  };
  const visibility = (tab) => run(tab.session, 'document.visibilityState');
  const drawsFrames = (tab) => run(tab.session, 'new Promise((resolve) => { requestAnimationFrame(() => resolve(true)); setTimeout(() => resolve(false), 1500); })');
  const expand = (tab, allFrames = false) => run(sw, `chrome.scripting.executeScript({ target: { tabId: ${tab.id}, allFrames: ${allFrames} }, func: ${expandHiddenComments} }).then((results) => results.length)`).catch((error) => `rejected: ${error.message}`);

  await run(sw, `chrome.storage.local.set(${JSON.stringify({ providers: [{ id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: `http://127.0.0.1:${mockPort}/v1`, defaultModel: 'm-a', models: ['m-a'] }], providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }], providerKeys: { ds: 'k' }, browserTools: [], barExpanded: true })})`);
  const mentioned = await openTab(`http://127.0.0.1:${mockPort}/fullpage`, false);
  await run(mentioned.session, 'scrollTo(0, 120)');
  const panel = await openTab(`chrome-extension://${ext}/panel.html`, true);
  ok('the mentioned tab is really hidden and draws no frame', await visibility(mentioned) === 'hidden' && await drawsFrames(mentioned) === false);
  await run(panel.session, `(async () => {
    const until = async (find) => { for (let i = 0; i < 100; i += 1) { const found = find(); if (found) { return found; } await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error('not found: ' + find); };
    (await until(() => document.querySelector('#prompt'))).focus();
    await until(() => document.querySelector('.preset'));
    document.execCommand('insertText', false, '@');
    const row = await until(() => [...document.querySelectorAll('#slash-menu:not([hidden]) .dd-opt')].find((option) => option.title.includes('/fullpage') || option.textContent.includes('/fullpage')) ?? document.querySelector('#slash-menu:not([hidden]) .dd-opt'));
    row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    row.click();
  })()`);
  const chipReady = async () => {
    while (!await run(panel.session, "Boolean(document.querySelector('#context-chips .is-tab') && !document.querySelector('#context-chips .is-tab.is-loading'))")) {
      await sleep(50);
    }

    return true;
  };
  ok('mentioning a background tab with comments finishes reading it', await within(chipReady(), 15000, HUNG) === true);
  await run(panel.session, "(() => { const prompt = document.querySelector('#prompt'); prompt.focus(); document.execCommand('insertText', false, 'so sánh'); prompt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()");
  const chats = () => log.filter((entry) => entry.url.endsWith('/chat/completions'));
  for (let attempt = 0; attempt < 50 && chats().length === 0; attempt += 1) {
    await sleep(100);
  }
  const sent = JSON.stringify(chats().at(-1)?.json.messages ?? []);
  ok('the question leaves with the article and the comments, clicked open ones too', ['Mô tả yêu cầu số 7', 'COMMENT-ONE', 'LOADED-C1-1', 'HIDDEN-REPLY-A', 'FRAME-COMMENT-C'].every((mark) => sent.includes(mark)), sent.slice(-300));
  ok('the background tab scrolls back to where it was', await run(mentioned.session, 'scrollY') === 120);
  await close(mentioned);

  const front = await openTab(`${site}/next`, true);

  const countLazy = (tab) => run(tab.session, "document.body.innerText.split('LAZY').length - 1");
  const lazy = await openTab(`${site}/lazy`, true);
  await within(expand(lazy), 20000, HUNG);
  const loaded = await countLazy(lazy);
  ok('a visible page still loads every region that waits 100 ms in view', loaded === 60, `${loaded} of 60`);
  await close(lazy);

  const busy = await openTab(`${site}/busy`, true);
  await within(expand(busy), 20000, HUNG);
  const seen = await countLazy(busy);
  ok('a visible page that blocks its main thread for 2 s still loads every region', seen === 12, `${seen} of 12`);
  await close(busy);

  const late = await openTab(`${site}/tall`, true);
  await run(sw, `chrome.scripting.executeScript({ target: { tabId: ${late.id} }, func: ${delaySecondFrame} }).then(() => null)`);
  await within(expand(late), 20000, HUNG);
  const drawn = await countLazy(late);
  ok('a visible page whose second frame comes 1.1 s late still loads every region', drawn === 12, `${drawn} of 12`);
  await close(late);

  const hiding = await openTab(`${site}/regions`, true);
  ok('the tab to hide midway starts visible', await visibility(hiding) === 'visible' && await drawsFrames(hiding));
  const hidingDone = expand(hiding);
  await scrolled(hiding);
  await show(front);
  const movedWhenHidden = await run(hiding.session, 'scrollY');
  ok('a tab hidden midway still finishes', await within(hidingDone, 10000, HUNG) === 1 && movedWhenHidden > 0 && await visibility(hiding) === 'hidden', `scrollY ${movedWhenHidden}`);
  ok('a tab hidden midway scrolls back', await run(hiding.session, 'scrollY') === 0);
  await close(hiding);

  const showing = await openTab(`${site}/regions`, false);
  const showingDone = expand(showing);
  await show(showing);
  ok('a tab shown midway finishes', await within(showingDone, 20000, HUNG) === 1 && await visibility(showing) === 'visible');
  ok('a tab shown midway scrolls back', await run(showing.session, 'scrollY') === 0);
  await close(showing);

  const closing = await openTab(`${site}/regions`, true);
  const closingDone = expand(closing);
  await scrolled(closing);
  await close(closing);
  const closed = await within(closingDone, 10000, HUNG);
  ok('a tab closed midway ends the read', closed !== HUNG, String(closed));

  const host = await openTab(`${site}/frame-host`, true);
  await sleep(500);
  ok('comments in a cross-origin frame below the fold do not hang a visible tab', await visibility(host) === 'visible' && await within(expand(host, true), 15000, HUNG) === 2);
} finally {
  await chrome.close();
  mock.closeAllConnections();
  mock.close();
  web.closeAllConnections();
  web.close();
}
