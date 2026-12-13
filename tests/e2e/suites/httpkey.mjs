import { setup, ok, ext, showPane } from '../harness.mjs';
const { context, server } = await setup();
const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html`);
await showPane(options, 'providers');
const tryBase = async (url) => {
  if (await options.$eval('.provider[data-id="ds"] .provider-body', (body) => body.hidden)) {
    await options.click('.provider[data-id="ds"] [data-action="edit"]');
  }
  await options.fill('.provider[data-id="ds"] [data-field="baseUrl"]', url);
  await options.fill('.provider[data-id="ds"] [data-field="key"]', 'test-key');
  await showPane(options, 'general');
  await options.click('.save');
  await options.waitForTimeout(300);

  return options.evaluate(() => ({ status: document.getElementById('status').textContent, pane: location.hash, focused: document.activeElement?.dataset.field ?? '' }));
};
const publicHttp = await tryBase('http://api.example.com/v1');
ok('a key over http to a public host is refused', publicHttp.status.includes('https://') && publicHttp.pane === '#providers' && publicHttp.focused === 'baseUrl', JSON.stringify(publicHttp));
const lan = await tryBase('http://192.168.1.20:11434/v1');
ok('a key over http to a LAN host is refused', lan.status.includes('https://') && lan.pane === '#providers' && lan.focused === 'baseUrl', JSON.stringify(lan));
await showPane(options, 'providers');
const loopback = await tryBase('http://127.0.0.1:11434/v1');
ok('http to a server on this computer still saves', !loopback.status.includes('https://'), JSON.stringify(loopback));
await context.close(); server.close();
