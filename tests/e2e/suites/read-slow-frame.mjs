import { createServer } from 'node:http';
import { ext, ok, runSkill, setup } from '../harness.mjs';

const { context, sw, panel, server, chats } = await setup();
const words = (name, count = 12) => Array.from({ length: count }, (_, i) => `<p>${name} part ${i}: the committee compared three routes and will vote in spring.</p>`).join('');
const shell = (src) => `<title>Shell</title><article><h1>Shell</h1>${words('SHELL')}</article>${src ? `<iframe id="inner" src="${src}" width="500" height="400"></iframe>` : ''}`;
const web = createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://x');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (pathname === '/ready') {
    res.end(`<!doctype html><title>Ready</title>${words('READY')}`);
  } else if (pathname === '/slow') {
    res.write(`<!doctype html><title>Slow</title>${words('EARLY')}`);
    if (searchParams.has('ms')) {
      setTimeout(() => res.end(words('LATE')), Number(searchParams.get('ms')));
    }
  } else if (pathname === '/nested') {
    res.write(`<!doctype html><title>Nested</title>${words('NESTED', 6)}`);
    setTimeout(() => res.end(words('INNERMOST')), 800);
  } else if (pathname === '/reviews') {
    const cards = Array.from({ length: Number(searchParams.get('n')) }, (_, i) => `<div><h3>Model ${i} wireless</h3><div class="review-widget"><div class="stars">4.5 stars (${100 + i} ratings)</div></div><p>$${i} free shipping</p></div>`).join('');
    res.end(`<!doctype html><title>Shop</title><main><h1>Shop</h1>${cards}</main><iframe id="inner" src="/ready" width="500" height="400"></iframe>`);
  } else if (pathname === '/replies') {
    res.write(`<!doctype html><title>Replies</title>${words('EARLY')}`);
    setTimeout(() => res.end(`<section class="comments"><button onclick="this.parentElement.innerHTML = [1, 2, 3].map((i) => '<div class=comment>REPLY number ' + i + ' from a reader of the plan</div>').join('')">Show comments</button></section>`), 350);
  } else if (pathname === '/rows') {
    res.write(`<!doctype html><title>Rows</title>${words('EARLY')}`);
    setTimeout(() => res.end(`<div id="box" style="height:200px;overflow:auto"><div id="list" style="height:2000px;position:relative"></div></div><script>
const draw = () => { const first = Math.floor(box.scrollTop / 40); list.innerHTML = Array.from({ length: 6 }, (_, i) => first + i).filter((i) => i < 50).map((i) => '<div data-index=' + i + ' style="position:absolute;height:40px;top:' + i * 40 + 'px">ROW-' + i + '</div>').join(''); };
box.onscroll = draw; draw();</script>`), 350);
  } else if (pathname === '/late-top') {
    res.write('<!doctype html><title>Late top</title>');
    setTimeout(() => res.end(shell(searchParams.get('frame'))), 5000);
  } else {
    res.end(`<!doctype html>${shell(searchParams.get('frame'))}`);
  }
});
await new Promise((resolve) => web.listen(0, resolve));
const base = `http://127.0.0.1:${web.address().port}`;
const isIdle = () => !document.body.classList.contains('busy');

/**
 * Ask about a page from a panel in a tab of its own, or press Stop after a while, running `after` steps once the named script has answered.
 * The list of attachments that follows the read has its own suite, attach-slow-frame, so its scripts answer nothing here.
 * @param {string} path
 * @param {{ prepare?: Function, after?: Record<string, Function>, stopAfter?: number, skill?: boolean, limit?: number }} [options]
 * @returns {Promise<{ sent: string, took: number, stopped: number, notes: string, scripts: Array<string> }>}
 */
async function ask (path, { prepare, after = {}, stopAfter = 0, skill = false, limit = 25000 } = {}) {
  const page = await context.newPage();
  const url = `${base}${path}`;
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForTimeout(700);
  const tabId = await sw.evaluate(async (target) => (await chrome.tabs.query({})).find((tab) => (tab.url || tab.pendingUrl) === target).id, url);
  const panel = await context.newPage();
  const pending = { ...after };
  await panel.exposeFunction('afterScript', async (name) => {
    const step = pending[name];
    delete pending[name];
    await step?.(page, () => { pending[name] = step; });
  });
  await panel.goto(`chrome-extension://${ext}/panel.html?source=${tabId}`);
  await panel.waitForSelector('.preset');
  await panel.evaluate(() => {
    const run = chrome.scripting.executeScript.bind(chrome.scripting);
    window.scripts = [];
    chrome.scripting.executeScript = async (injection) => {
      if (document.querySelector('.message.assistant')) {
        return [];
      }
      window.scripts.push(injection.func?.name ?? 'file');
      const results = await run(injection);
      await window.afterScript(injection.func?.name ?? 'file');

      return results;
    };
  });
  prepare?.(page);
  const before = chats().length;
  const startedAt = Date.now();
  if (skill) {
    await panel.click('.preset:has-text("Tóm tắt")');
  } else {
    await panel.fill('#prompt', 'Summarize this page');
    await panel.press('#prompt', 'Enter');
  }
  let stopped = Infinity;
  if (stopAfter) {
    await panel.waitForTimeout(stopAfter);
    const stopAt = Date.now();
    await panel.click('#send');
    stopped = await panel.waitForFunction(isIdle, null, { timeout: 4000 }).then(() => Date.now() - stopAt, () => Infinity);
    await panel.waitForTimeout(4000);
  } else {
    while (chats().length === before && Date.now() - startedAt < limit) {
      await panel.waitForTimeout(50);
    }
  }
  const answer = {
    sent: chats().length > before ? JSON.stringify(chats().at(-1).json.messages) : '',
    took: Date.now() - startedAt,
    stopped,
    notes: await panel.$$eval('.message', (list) => list.map((item) => `${item.className}: ${item.textContent}`).join(' | ')),
    scripts: await panel.evaluate(() => window.scripts),
  };
  await panel.close();
  await page.close().catch(() => {});

  return answer;
}
const show = ({ sent, scripts, ...rest }) => JSON.stringify({ sent: sent.length, lastScript: scripts.at(-1), ...rest }).slice(0, 300);
const NOTE = 'still loading';

await panel.evaluate(() => {
  const run = chrome.scripting.executeScript.bind(chrome.scripting);
  window.captureSteps = [];
  window.pauseAfter = '';
  chrome.scripting.executeScript = async (injection) => {
    const name = injection.func === undefined ? 'file' : [injection.func.name, ...injection.args ?? []].join(' ');
    window.captureSteps.push(name);
    const results = await run(injection);
    if (name === window.pauseAfter) {
      await new Promise((resolve) => { window.resume = resolve; });
    }

    return results;
  };
  chrome.tabs.captureVisibleTab = async () => {
    window.captureSteps.push('capture');

    return 'data:image/jpeg;base64,AAAA';
  };
});
await panel.evaluate(() => {
  const run = chrome.scripting.executeScript;
  chrome.scripting.executeScript = async (injection) => {
    const results = await run(injection);
    if (injection.args?.[0] === 'capture-hide') {
      throw new Error('The answer was lost');
    }

    return results;
  };
  window.restore = () => { chrome.scripting.executeScript = run; };
});
await runSkill(panel, 'design');
await panel.waitForSelector('.message.error', { timeout: 8000 });
const hideSteps = (await panel.evaluate(() => window.captureSteps)).join();
ok('the sidebar comes back when hiding it fails', hideSteps.endsWith('controlOverlay capture-hide,controlOverlay capture-show'), hideSteps);
await panel.evaluate(() => window.restore());

for (const [pauseAfter, expected] of [
  ['collectDesignSignals', 'collectDesignSignals'],
  ['controlOverlay capture-hide', 'collectDesignSignals,controlOverlay capture-hide,controlOverlay capture-show'],
]) {
  await panel.evaluate((name) => Object.assign(window, { captureSteps: [], pauseAfter: name, resume: null }), pauseAfter);
  await runSkill(panel, 'design');
  await panel.waitForFunction(() => window.resume, null, { timeout: 8000, polling: 50 });
  await panel.click('#send');
  await panel.waitForFunction(isIdle, null, { timeout: 4000, polling: 50 });
  await panel.evaluate(() => window.resume());
  await panel.waitForTimeout(500);
  const steps = (await panel.evaluate(() => window.captureSteps)).join();
  ok(`Stop after ${pauseAfter} takes no screenshot and leaves the sidebar shown`, steps === expected, steps);
}

let turn = await ask('/top?frame=/ready');
ok('a ready frame is read in full, with no note', turn.sent.includes('SHELL part 11') && turn.sent.includes('READY part 11') && !turn.sent.includes(NOTE), show(turn));

turn = await ask('/top?frame=/slow?ms=1500');
ok('a frame that loads within the limit is read in full, with no note', turn.sent.includes('LATE part 11') && !turn.sent.includes(NOTE), show(turn));

const nest = (page) => page.evaluate(() => {
  const frame = document.createElement('iframe');
  Object.assign(frame, { src: '/nested', width: 500, height: 400 });
  document.getElementById('inner').contentDocument.body.append(frame);

  return new Promise((resolve) => {
    const check = () => (frame.contentDocument?.body?.textContent.includes('NESTED') ? resolve() : setTimeout(check, 10));
    check();
  });
});
turn = await ask('/top?frame=/ready', { after: { expandTruncatedText: nest } });
ok('a nested frame that appears while the page is read is read in full', turn.sent.includes('INNERMOST part 11') && turn.sent.includes('READY part 11') && !turn.sent.includes(NOTE), show(turn));

let files = 0;
const nestLate = async (page, again) => {
  files += 1;
  await (files === 2 ? nest(page) : again());
};
turn = await ask('/top?frame=/ready', { after: { file: nestLate } });
ok('a nested frame that appears just before the articles are read is read in full', files === 2 && turn.sent.includes('INNERMOST part 11'), show(turn));

const reload = (path) => async (page) => {
  await page.evaluate((src) => { document.getElementById('inner').src = src; }, path);
  await page.waitForFunction(() => document.getElementById('inner').contentDocument?.body?.textContent.includes('EARLY'), null, { polling: 10 });
};
let articles = 0;
const reloadAfterArticles = async (page, again) => {
  articles += 1;
  await (articles === 2 ? reload('/replies')(page) : again());
};
turn = await ask('/top?frame=/ready', { after: { readArticle: reloadAfterArticles } });
ok('comments of a frame that reloads after its article was read are opened and read', turn.sent.includes('REPLY number 3') && !turn.sent.includes(NOTE), show(turn));

turn = await ask('/top?frame=/ready', { after: { collectPageExtras: reload('/rows') } });
ok('a long list of a frame that reloads before lists are read is read in full', turn.sent.includes('ROW-49') && !turn.sent.includes(NOTE), show(turn));

turn = await ask('/late-top?frame=/slow?ms=1600');
ok('a slow page leaves its frames their own time to load', turn.sent.includes('LATE part 11') && !turn.sent.includes(NOTE), show(turn));

const addStuckFrame = (page) => page.evaluate(() => {
  const frame = document.createElement('iframe');
  frame.src = '/slow';
  document.body.append(frame);

  return new Promise((resolve) => {
    const check = () => (frame.contentDocument?.body?.textContent.includes('EARLY') ? resolve() : setTimeout(check, 10));
    check();
  });
});
for (const step of ['expandTruncatedText', 'expandHiddenComments']) {
  turn = await ask('/top?frame=/ready', { after: { [step]: addStuckFrame } });
  ok(`a frame that appears after ${step} and never finishes costs neither the ready frames nor the time`, turn.took < 9000 && turn.sent.includes('READY part 11') && turn.sent.includes(NOTE), show(turn));
}

turn = await ask('/reviews?n=60', { after: { expandHiddenComments: () => new Promise((resolve) => { setTimeout(resolve, 21000); }) }, limit: 90000 });
ok('a page that is slow but still works is read in full with its frames, with no note', turn.took > 21000 && turn.sent.includes('Model 59') && turn.sent.includes('READY part 11') && !turn.sent.includes(NOTE), show(turn));

turn = await ask('/top?frame=/slow?ms=16000');
ok('a slower frame gives what has arrived, and the model is told', turn.took < 9000 && turn.sent.includes('SHELL part 11') && turn.sent.includes('EARLY part 11') && turn.sent.includes(NOTE), show(turn));

turn = await ask('/top?frame=/slow');
ok('a frame that never finishes does not hold the question', turn.took < 9000 && turn.sent.includes('SHELL part 11') && turn.sent.includes(NOTE), show(turn));

turn = await ask('/top?frame=/slow', { skill: true });
ok('a frame that never finishes does not hold a skill', turn.took < 9000 && turn.sent.includes('SHELL part 11'), show(turn));

ok('the chat says that only a part of the page was read', turn.notes.includes('Shell · chỉ đọc được một phần'), turn.notes);

turn = await ask('/top?frame=/slow', { after: { readArticle: (page) => { setTimeout(() => page.evaluate(() => document.getElementById('inner').remove()), 300); } } });
ok('a frame removed while it loads ends the wait', turn.took < 9000 && turn.sent.includes('SHELL part 11'), show(turn));

turn = await ask('/top', { after: { readArticle: (page) => page.goto(`${base}/slow`, { waitUntil: 'commit' }) } });
ok('a tab that navigates midway to a page that never loads does not hold the question', turn.took < 9000 && turn.sent.includes('EARLY part 11') && !turn.sent.includes('SHELL part 0'), show(turn));

turn = await ask('/slow');
ok('a page that never finishes loading is read as far as it has arrived', turn.took < 13000 && turn.sent.includes('EARLY part 11') && turn.sent.includes(NOTE), show(turn));

const freeze = (page) => {
  page.evaluate(() => { const end = Date.now() + 17000; while (Date.now() < end); }).catch(() => {});
};
turn = await ask('/top?frame=/ready', { after: { readArticle: freeze }, limit: 40000 });
ok('a page that is busy for long is read in full once it answers', turn.sent.includes('SHELL part 11') && turn.sent.includes('READY part 11'), show(turn));

turn = await ask('/reviews?n=60', { stopAfter: 1000 });
ok('Stop while comments are expanded runs no further script in the page', turn.stopped < 1000 && turn.scripts.at(-1) === 'expandHiddenComments', show(turn));

for (const [label, path, options] of [
  ['the page itself loads', '/slow', { stopAfter: 1000 }],
  ['a frame loads', '/top?frame=/slow', { stopAfter: 1000 }],
  ['the page is frozen', '/top', { stopAfter: 1000, prepare: freeze }],
  ['a skill reads the page', '/top?frame=/slow', { stopAfter: 1000, skill: true }],
]) {
  turn = await ask(path, options);
  ok(`Stop while ${label} ends the turn at once and sends nothing`, turn.stopped < 1000 && !turn.sent && turn.notes.includes('message meta'), show(turn));
}

await context.close();
server.close();
web.closeAllConnections();
web.close();
