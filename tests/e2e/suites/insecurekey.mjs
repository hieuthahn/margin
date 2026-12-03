import { setup, ok, ext } from '../harness.mjs';
const { context, sw, panel, server } = await setup();
const sent = [];
const fake = async (route) => {
  const request = route.request();
  const headers = request.headers();
  sent.push({ url: request.url(), key: headers.authorization ?? headers['x-api-key'] ?? '' });
  if (request.url().includes('/models')) {
    return route.fulfill({ json: { data: [{ id: 'm-a' }] } });
  }
  return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `data: ${JSON.stringify({ choices: [{ delta: { content: 'LEAKED' } }] })}\n\ndata: [DONE]\n\n` });
};
await context.route('http://margin-api.invalid/**', fake);
await context.route('http://10.255.255.1/**', fake);
const useProvider = (patch, key = 'k') => sw.evaluate(({ p, k }) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((x) => ({ ...x, ...p })), providerKeys: { ds: k } })), { p: patch, k: key });
const refused = (text, host) => text.includes(`Margin không gửi key tới ${host}`);

const testOnOptions = async () => {
  const opt = await context.newPage();
  await opt.goto(`chrome-extension://${ext}/options.html#providers`);
  await opt.waitForSelector('#pane-providers:not([hidden])');
  await opt.evaluate(() => {
    chrome.permissions.request = async () => true;
  });
  const row = opt.locator('.provider[data-id="ds"]');
  if (!await row.locator('[data-field="key"]').isVisible()) {
    await row.locator('[data-action="edit"]').click();
  }
  await row.locator('[data-action="test"]').click();
  await opt.waitForFunction(() => /ok|fail/.test(document.querySelector('.provider[data-id="ds"] .result').className), null, { timeout: 15000 });
  const result = { text: await row.locator('.result').textContent(), className: await row.locator('.result').getAttribute('class') };
  await opt.close();

  return result;
};

await useProvider({ baseUrl: 'http://margin-api.invalid/v1' });
const publicTest = await testOnOptions();
ok('Test refuses to send a key over http to a public host', refused(publicTest.text, 'margin-api.invalid') && publicTest.className.includes('fail'), publicTest.text);
ok('no request reached the public http host from Test', sent.length === 0, JSON.stringify(sent));

await useProvider({ baseUrl: 'http://10.255.255.1/v1' });
const lanTest = await testOnOptions();
ok('Test refuses to send a key over http to a LAN host', refused(lanTest.text, '10.255.255.1'), lanTest.text);
ok('no request reached the LAN http host from Test', sent.length === 0, JSON.stringify(sent));

await useProvider({ baseUrl: 'http://10.255.255.1/v1' }, '');
const keyless = await testOnOptions();
ok('Test without a key still reaches a LAN http host', keyless.className.includes('ok') && sent.length === 1 && sent[0].key === '', `${keyless.text} ${JSON.stringify(sent)}`);
sent.length = 0;

const ask = async (text) => {
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
  const settled = await panel.waitForSelector('.message.error .error-text, .message.assistant .reply-actions', { timeout: 15000 }).catch(() => null);

  return settled ? panel.$$eval('.message.error .error-text', (nodes) => nodes.at(-1)?.textContent ?? '') : '';
};

await useProvider({ baseUrl: 'http://margin-api.invalid/v1', preset: 'deepseek' });
const chatError = await ask('chào');
ok('chat refuses to send a key over http to a public host', refused(chatError, 'margin-api.invalid'), chatError);
ok('no chat request reached the public http host', sent.length === 0, JSON.stringify(sent));

await useProvider({ baseUrl: 'http://margin-api.invalid/v1', preset: 'anthropic' });
const anthropicError = await ask('chào lần nữa');
ok('Anthropic chat refuses to send a key over http to a public host', refused(anthropicError, 'margin-api.invalid'), anthropicError);
ok('no Anthropic request reached the public http host', sent.length === 0, JSON.stringify(sent));
await context.close(); server.close();
