import { ok, setup, sleep } from '../harness.mjs';

const pingHost = (panel) => panel.evaluate(() => new Promise((resolve) => {
  const host = chrome.runtime.connectNative('dev.margin.host');
  host.onMessage.addListener((message) => {
    resolve(message?.type ?? 'no type');
    host.disconnect();
  });
  host.onDisconnect.addListener((closed) => resolve(`closed: ${closed.error?.message ?? 'no reason'}`));
  host.postMessage({ type: 'ping' });
}));
const waitGrantWindow = async (h) => {
  for (let tries = 0; tries < 60; tries += 1) {
    const { contexts } = await h.send('browsingContext.getTree', {});
    if (contexts.some((context) => context.url.includes('/grant.html'))) {
      return true;
    }
    await sleep(100);
  }

  return false;
};

const h = await setup({ grantNative: false });
try {
  const panel = await h.openOverlay();
  await sleep(500);
  ok('a frame gets no native host port before native messaging is granted', await panel.evaluate(() => chrome.runtime.connectNative === undefined));

  const declined = panel.evaluate(() => chrome.permissions.request({ permissions: ['nativeMessaging'] }));
  ok('a permission request opens Margin\'s grant window', await waitGrantWindow(h));
  await sleep(500);
  await h.answerGrantWindow(false);
  ok('closing the grant window answers the frame with false', await Promise.race([declined, sleep(5000).then(() => 'timeout')]) === false);

  const allowed = panel.evaluate(() => chrome.permissions.request({ permissions: ['nativeMessaging'] }));
  await waitGrantWindow(h);
  await sleep(1000);
  const pressed = await h.answerGrantWindow(true);
  await sleep(1500);
  const accepted = await h.acceptPermissionPrompt();
  ok('Allow in the grant window raises the browser prompt, and accepting it grants the frame', accepted.length > 0 && await Promise.race([allowed, sleep(5000).then(() => 'timeout')]) === true, JSON.stringify({ pressed, accepted }));
  await panel.waitFor(() => typeof chrome.runtime.connectNative === 'function');
  const reply = await pingHost(panel);
  ok('after that grant the overlay talks to the installed native host', reply === 'pong', reply);
} finally {
  await h.close();
}
