import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'm-a' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const waitDone = (frame) => frame.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });

await panel.fill('#prompt', 'Original idle question');
await panel.press('#prompt', 'Enter');
await waitDone(panel);
const [conv1] = await stored();
ok('first conversation saved', Boolean(conv1?.id), JSON.stringify(conv1?.id));

const page2 = await context.newPage();
await page2.goto(`http://localhost:${port}/page`);
await page2.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw, 2));
const panel2 = await (await page2.waitForSelector('#crest')).contentFrame();
await panel2.waitForSelector('.preset');

await panel2.click('#toggle-history');
await panel2.click(`.history-row[data-id="${conv1.id}"] .history-item`);
await panel2.waitForSelector('.message.user');

await panel.click('#toggle-history');
await panel.click(`.history-row[data-id="${conv1.id}"] .history-delete`);
await panel.waitForFunction((id) => !document.querySelector(`.history-row[data-id="${id}"]`), conv1.id);
await panel2.waitForTimeout(300);

await panel2.fill('#prompt', 'Message from second panel after delete');
await panel2.press('#prompt', 'Enter');
await waitDone(panel2);

const afterIdleSend = await stored();
ok('deleted conversation does not come back when idle panel sends', !afterIdleSend.some((c) => c.id === conv1.id), JSON.stringify(afterIdleSend.map((c) => c.id)));
ok('deleted conversation messages do not reappear', !afterIdleSend.some((c) => c.messages.some((m) => m.text === 'Original idle question')), JSON.stringify(afterIdleSend.map((c) => c.messages.map((m) => m.text))));

await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: 'slow' })) })));
await panel.click('#new-chat');
await panel.fill('#prompt', 'Original busy question');
await panel.press('#prompt', 'Enter');
await waitDone(panel);
const conv2 = (await stored()).find((c) => c.messages.some((m) => m.text === 'Original busy question'));
ok('second conversation saved', Boolean(conv2?.id), JSON.stringify(conv2?.id));

await panel2.click('#toggle-history');
await panel2.click(`.history-row[data-id="${conv2.id}"] .history-item`);
await panel2.waitForSelector('.message.user');
await panel2.click('#claim-here');
await panel2.waitForFunction(() => !document.getElementById('composer').inert);

await panel2.fill('#prompt', 'Mid-stream follow-up');
await panel2.press('#prompt', 'Enter');
await panel2.waitForFunction(() => {
  const reply = document.querySelector('.message.assistant:last-of-type')?.cloneNode(true);
  reply?.querySelector('.reply-pending')?.remove();

  return document.body.classList.contains('busy') && /\bt\d+\b/.test(reply?.textContent ?? '');
}, null, { timeout: 10000 });
await panel2.evaluate(() => {
  const rawRequest = navigator.locks.request.bind(navigator.locks);
  window.countSaves = false;
  window.saveAttempts = 0;
  navigator.locks.request = (name, ...rest) => {
    if (window.countSaves && name === 'margin:conversations') {
      window.saveAttempts += 1;
    }

    return rawRequest(name, ...rest);
  };
});

await panel.click('#toggle-history');
await panel.click(`.history-row[data-id="${conv2.id}"] .history-delete`);
await panel.waitForFunction((id) => !document.querySelector(`.history-row[data-id="${id}"]`), conv2.id);
for (let i = 0; i < 50 && (await stored()).some((c) => c.id === conv2.id); i += 1) {
  await panel.waitForTimeout(100);
}
ok('the delete reached storage while the reply was still streaming', await panel2.evaluate(() => document.body.classList.contains('busy')));
await panel2.evaluate(() => { window.countSaves = true; });

await panel2.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
ok('the reply that finished after the delete still tried to save once the delete was in storage', await panel2.evaluate(() => window.saveAttempts) > 0);
ok('the thread is empty after the chat was deleted mid-stream', await panel2.evaluate(() => document.querySelectorAll('#thread .message').length) === 0);
const afterBusyFinish = await stored();
ok('conversation deleted mid-stream does not resurrect when reply finishes', !afterBusyFinish.some((c) => c.id === conv2.id), JSON.stringify(afterBusyFinish.map((c) => c.id)));

await page2.close();
await page.close();
await context.close();
server.close();
