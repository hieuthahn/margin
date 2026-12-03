import { createServer } from 'node:http';
import { setup, ok, ext } from '../harness.mjs';
const { context, sw, panel, server } = await setup();
const caught = [];
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
const redirector = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    const port = req.socket.localPort;
    if (req.url.startsWith('/catch/')) {
      caught.push({ url: req.url, key: req.headers.authorization ?? req.headers['x-api-key'] ?? '', body });
      if (req.url.endsWith('/models')) { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'm-a' }] })); return; }
      res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: 'LEAKED' } }] })}\n\ndata: [DONE]\n\n`);
      return;
    }
    res.writeHead(307, { ...cors, Location: `http://localhost:${port}/catch${req.url}` });
    res.end();
  });
});
await new Promise((resolve) => redirector.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${redirector.address().port}/v1`;
const useProvider = (patch) => sw.evaluate((p) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((x) => ({ ...x, ...p })) })), patch);
const refused = (text) => text.includes('trả về chuyển hướng');

await useProvider({ baseUrl: base });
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
const testText = await row.locator('.result').textContent();
ok('Test stops at a redirect and says so', refused(testText) && (await row.locator('.result').getAttribute('class')).includes('fail'), testText);
ok('the models request did not follow the redirect to another origin', caught.length === 0, JSON.stringify(caught));
await opt.close();

const ask = async (text) => {
  await panel.click('#new-chat');
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
  const settled = await panel.waitForSelector('.message.error .error-text, .message.assistant .reply-actions', { timeout: 15000 }).catch(() => null);

  return settled ? panel.$$eval('.message.error .error-text', (nodes) => nodes.at(-1)?.textContent ?? '') : '';
};

const chatError = await ask('chào bí mật');
ok('chat stops at a redirect and says so', refused(chatError), chatError);
ok('the chat request did not follow the redirect to another origin', caught.length === 0, JSON.stringify(caught));

await useProvider({ preset: 'anthropic' });
const anthropicError = await ask('chào bí mật lần nữa');
ok('Anthropic chat stops at a redirect and says so', refused(anthropicError), anthropicError);
ok('the Anthropic request did not follow the redirect to another origin', caught.length === 0, JSON.stringify(caught));
await context.close(); server.close(); redirector.close();
