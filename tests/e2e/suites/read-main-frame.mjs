import { createServer } from 'node:http';
import { ext, ok, setup } from '../harness.mjs';

const { context, sw, server, chats } = await setup();
const words = (name, count = 12) => Array.from({ length: count }, (_, i) => `<p>${name} part ${i}: the committee compared three routes and will vote in spring.</p>`).join('');
const held = [];
const web = createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://x');
  const start = () => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.write('<!doctype html>');
  };
  if (pathname === '/unanswered') {
    held.push(() => {
      start();
      res.end(words('FRAME'));
    });
  } else if (pathname === '/unfinished') {
    start();
    res.write(words('START'));
    held.push(() => res.end(words('FRAME')));
  } else if (pathname === '/ready') {
    start();
    res.end(words('READY', 40));
  } else if (searchParams.has('frameset')) {
    start();
    res.end(`<title>Set</title><frameset cols="20%,80%"><frame src="${searchParams.get('frame')}"><frame src="/ready"></frameset>`);
  } else {
    start();
    res.end(`<title>Shell</title><style>body{margin:0}iframe{display:block;border:0}</style><h1>Shell</h1><article>${words('SHELL', searchParams.has('long') ? 40 : 3)}${searchParams.has('more') ? '<p>The rest is hidden… <button onclick="this.parentElement.textContent = \'OPENED rest of the article.\'">Read more</button></p>' : ''}</article><iframe id="inner" src="${searchParams.get('frame')}" style="${searchParams.get('style')}"></iframe>${searchParams.has('ad') ? '<iframe src="/unfinished" width="300" height="250"></iframe>' : ''}`);
  }
});
await new Promise((resolve) => web.listen(0, resolve));
const base = `http://127.0.0.1:${web.address().port}`;
const other = `http://localhost:${web.address().port}`;
const NOTE = 'still loading';
// Firefox reports the blank document of a frame whose server has not answered as loaded, so Margin cannot wait for it there.
const knowsUnanswered = !process.env.MARGIN_FIREFOX;
const FILLS = 'width:80vw;height:90vh';
const SMALL = 'width:300px;height:250px';
const answer = (count = held.length) => held.splice(0, count).forEach((release) => release());

/**
 * Ask about a page whose iframe the server holds back. The test releases it a set time after Margin starts to wait for frames,
 * or once the articles were read, while Margin is kept from reading on.
 * @param {{ frame?: string, style?: string, ad?: number, long?: number, frameset?: number, more?: number }} params
 * @param {{ answerAfter?: number, answerCount?: number, afterArticles?: boolean, refusesMeasure?: boolean, refusesArticle?: boolean, stopAfter?: number }} [options]
 * @returns {Promise<{ sent: string, took: number, stopped: number, notes: string }>} took counts from the start of the wait for frames
 */
async function ask ({ frame = '/unfinished', style = FILLS, ...rest }, { answerAfter, answerCount, afterArticles = false, refusesMeasure = false, refusesArticle = false, stopAfter } = {}) {
  held.length = 0;
  const page = await context.newPage();
  const url = `${base}/top?${new URLSearchParams({ frame, style, ...rest })}`;
  await page.goto(`${base}/ready`);
  await page.evaluate((next) => { location.href = next; }, url);
  while (held.length < (rest.ad ? 2 : 1)) {
    await page.waitForTimeout(20);
  }
  const tabId = await sw.evaluate(async (target) => (await chrome.tabs.query({})).find((tab) => (tab.url || tab.pendingUrl) === target).id, url);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${ext}/panel.html?source=${tabId}`);
  await panel.waitForSelector('.preset');
  await panel.evaluate(([pauses, refuses, failsArticle]) => {
    const run = chrome.scripting.executeScript.bind(chrome.scripting);
    Object.assign(window, { waitsForFrames: false, resume: null });
    const executeScript = async (injection) => {
      window.waitsForFrames ||= Boolean(injection.target.allFrames);
      if (refuses && injection.func?.name === 'measureView') {
        throw new Error('Frame with ID 7 was removed.');
      }
      const results = await run(injection);
      if (failsArticle && injection.target.allFrames && injection.func?.name === 'readArticle') {
        return results.map(({ frameId, result }) => (frameId === 0 ? { frameId, result } : { frameId, error: new Error('Failed') }));
      }
      if (pauses && injection.target.allFrames && injection.func?.name === 'readArticle') {
        await new Promise((resolve) => { window.resume = resolve; });
      }

      return results;
    };
    Object.defineProperty(chrome, 'scripting', { value: { ...chrome.scripting, executeScript }, configurable: true });
  }, [afterArticles, refusesMeasure, refusesArticle]);
  const before = chats().length;
  await panel.fill('#prompt', 'Summarize this page');
  await panel.press('#prompt', 'Enter');
  await panel.waitForFunction(() => window.waitsForFrames, null, { polling: 20 });
  const startedAt = Date.now();
  let stopped = Infinity;
  let timer = 0;
  if (answerAfter !== undefined) {
    timer = setTimeout(() => answer(answerCount), answerAfter);
  }
  if (afterArticles) {
    await panel.waitForFunction(() => Boolean(window.resume), null, { polling: 20 });
    answer();
    await page.waitForFunction(() => document.getElementById('inner').contentDocument?.readyState === 'complete', null, { polling: 20 });
    await panel.evaluate(() => window.resume());
  }
  if (stopAfter) {
    await panel.waitForTimeout(stopAfter);
    const stopAt = Date.now();
    await panel.click('#send', { timeout: 3000 }).catch(() => {});
    stopped = await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 4000, polling: 20 }).then(() => Date.now() - stopAt, () => Infinity);
    await panel.waitForTimeout(1500);
  } else {
    while (chats().length === before && Date.now() - startedAt < 25000) {
      await panel.waitForTimeout(20);
    }
  }
  const result = {
    sent: chats().length > before ? JSON.stringify(chats().at(-1).json.messages) : '',
    took: Date.now() - startedAt,
    stopped,
    notes: await panel.$$eval('.message.meta', (list) => list.map((item) => item.textContent).join(' | ')),
  };
  clearTimeout(timer);
  answer();
  await panel.close();
  await page.close();

  return result;
}
const show = ({ sent, ...rest }) => JSON.stringify({ sent: sent.length, start: sent.includes('START part 11'), frame: sent.includes('FRAME part 11'), note: sent.includes(NOTE), ...rest });
const isWhole = ({ sent }) => sent.includes('FRAME part 11') && !sent.includes(NOTE);

let turn;
for (const [label, frame] of [
  ...(knowsUnanswered ? [['has not answered', '/unanswered'], ['of another site has not answered', `${other}/unanswered`]] : []),
  ['has not finished', '/unfinished'],
]) {
  turn = await ask({ frame }, { answerAfter: 3500 });
  ok(`a frame that fills the view and ${label} yet is waited for and read in full, with no note`, isWhole(turn), show(turn));
}

turn = await ask({ frame: knowsUnanswered ? '/unanswered' : '/unfinished', frameset: 1 }, { answerAfter: 3500 });
ok('every frame of a frameset is waited for, since the page has no text of its own', isWhole(turn) && turn.sent.includes('READY part 39'), show(turn));

turn = await ask({ style: SMALL, long: 1 }, { afterArticles: true });
ok('a small frame that finishes before its text is read gets no note', isWhole(turn), show(turn));

turn = await ask({ ad: 1 }, { answerAfter: 3500, answerCount: 1 });
ok('a stuck ad beside the frame that fills the view adds no wait, and keeps the note', turn.took < 6500 && turn.sent.includes('FRAME part 11') && turn.sent.includes(NOTE), show(turn));

turn = await ask({});
ok('a frame that fills the view and never finishes holds the question for a limited time', turn.took > 7000 && turn.took < 12000 && turn.sent.includes('START part 11') && turn.sent.includes(NOTE), show(turn));

for (const [label, style] of [
  ['small', SMALL],
  ['far below the view', `${FILLS};margin-top:300vh`],
  ['hidden', `${FILLS};position:fixed;top:0;visibility:hidden`],
  ['transparent', `${FILLS};position:fixed;top:0;opacity:0`],
  ['open to clicks on the page behind it', `${FILLS};position:fixed;top:0;pointer-events:none`],
]) {
  turn = await ask({ style });
  ok(`a frame that is ${label} gets no extra time`, turn.took < 5500 && turn.sent.includes('START part 11') && turn.sent.includes(NOTE), show(turn));
}

turn = await ask({ more: 1, long: 1 }, { refusesMeasure: true });
ok('a page whose frames cannot be measured is read as before, with its hidden text opened and the note', turn.took < 5500 && turn.sent.includes('OPENED rest') && turn.sent.includes('START part 11') && turn.sent.includes(NOTE), show(turn));

turn = await ask({ style: SMALL, long: 1 }, { answerAfter: 2500, refusesArticle: true });
ok('a late frame whose article cannot be read keeps the note', turn.sent.includes('SHELL part 39') && !turn.sent.includes('FRAME part 11') && turn.sent.includes(NOTE), show(turn));

turn = await ask({}, { stopAfter: 3500 });
ok('Stop while Margin waits for the frame that fills the view ends the turn at once', turn.stopped < 1000 && !turn.sent, show(turn));

await context.close();
server.close();
web.closeAllConnections();
web.close();
