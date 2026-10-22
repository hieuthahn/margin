import { log, ok, setup, sleep } from '../harness.mjs';

const h = await setup();
try {
  console.log('browser', h.version);
  ok('the relay answers an allowed call from a Margin frame', Array.isArray((await h.relay('tabs.query', [{}])).value));
  ok('the relay refuses a call outside its list', /does not relay/.test((await h.relay('tabs.remove', [1])).error ?? ''));
  ok('the relay refuses a page script it does not know', /no page script/.test((await h.relay('scripting.executeScript', [{ target: { tabId: h.pageTab.id }, func: 'evil' }])).error ?? ''));
  ok('the relay refuses a script file of its own choosing', /only its own/.test((await h.relay('scripting.executeScript', [{ target: { tabId: h.pageTab.id }, files: ['evil.js'] }])).error ?? ''));
  const fromPage = await h.page.evaluate(() => typeof globalThis.browser?.runtime?.sendMessage);
  ok('the web page itself has no way to reach the relay', fromPage === 'undefined', fromPage);

  const panel = await h.openOverlay();
  ok('the overlay frames a working panel inside the page', (await h.overlayState()).open && await panel.evaluate(() => document.querySelectorAll('button').length > 10));
  const apis = await panel.evaluate(() => ({ tabs: typeof chrome.tabs?.query, session: typeof chrome.storage.session?.get, scripting: typeof chrome.scripting?.executeScript, connectNative: typeof chrome.runtime.connectNative }));
  ok('the shim fills the APIs Firefox keeps from the frame', apis.tabs === 'function' && apis.session === 'function' && apis.scripting === 'function', JSON.stringify(apis));
  const windows = await panel.evaluate(async (tabId) => [(await chrome.windows.getCurrent()).id, (await chrome.tabs.get(tabId)).windowId], h.pageTab.id);
  ok('the current window is the window that holds the frame', windows[0] === windows[1], JSON.stringify(windows));

  await panel.click('#prompt');
  await panel.type('Tóm tắt');
  await panel.press('Enter');
  await panel.waitFor(() => !document.body.classList.contains('busy') && document.querySelector('.message.assistant'), [], 20000);
  const sent = JSON.stringify(log.filter((entry) => entry.url.endsWith('/chat/completions')).at(-1)?.json.messages ?? []);
  ok('the panel reads the page through the relayed scripting API', sent.includes('Đoạn nội dung số 11'), sent.slice(0, 200));

  const heard = panel.evaluate(() => new Promise((resolve) => {
    const timer = setTimeout(() => resolve('none'), 8000);
    chrome.tabs.onUpdated.addListener(function onUpdated (tabId, changeInfo) {
      if (changeInfo.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(tabId);
      }
    });
  }));
  await sleep(300);
  await h.openTab(`${h.mockBase}/page?second`);
  ok('tab events reach the frame through the background', typeof await heard === 'number');
} finally {
  await h.close();
}
