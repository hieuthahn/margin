import { ok, setup, sleep } from '../harness.mjs';

const before = await setup({ grantNative: false });
try {
  const panel = await before.openOverlay();
  await sleep(500);
  ok('a frame gets no native host port before native messaging is granted', await panel.evaluate(() => chrome.runtime.connectNative === undefined));
  const asked = panel.evaluate(() => chrome.permissions.request({ permissions: ['nativeMessaging'] }));
  const grantWindow = await (async () => {
    for (let tries = 0; tries < 60; tries += 1) {
      const { contexts } = await before.send('browsingContext.getTree', {});
      const found = contexts.find((context) => context.url.includes('/grant.html'));
      if (found) {
        return found.context;
      }
      await sleep(100);
    }
    return null;
  })();
  ok('a permission request opens Margin\'s grant window', Boolean(grantWindow));
  await before.browserUi.evaluate(() => {
    for (const win of Services.wm.getEnumerator('navigator:browser')) {
      if (win.gBrowser.currentURI.spec.includes('/grant.html')) {
        win.close();
      }
    }
  });
  ok('closing the grant window answers the frame with false', await Promise.race([asked, sleep(5000).then(() => 'timeout')]) === false);
} finally {
  await before.close();
}

const after = await setup();
try {
  const panel = await after.openOverlay();
  await panel.waitFor(() => typeof chrome.runtime.connectNative === 'function');
  const reply = await panel.evaluate(() => new Promise((resolve) => {
    const host = chrome.runtime.connectNative('dev.margin.host');
    host.onMessage.addListener((message) => {
      resolve(message?.type ?? 'no type');
      host.disconnect();
    });
    host.onDisconnect.addListener((closed) => resolve(`closed: ${closed.error?.message ?? 'no reason'}`));
    host.postMessage({ type: 'ping' });
  }));
  ok('the overlay talks to the installed native host through the relay', reply === 'pong', reply);
} finally {
  await after.close();
}
