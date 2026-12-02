import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup({ model: 'm-a' });
const waitDone = (frame) => frame.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });

const now = Date.now() - 5000;
const seed = (id, text) => ({
  id,
  title: `Chat ${id}`,
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { role: 'user', text: `Old ${text}`, sentAt: now - 500 },
    { role: 'assistant', text: `Reply ${text}` },
  ],
});

await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [
  seed('conv-live', 'live'),
  seed('conv-stale', 'stale'),
]);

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

// Goal 3b: Stale History row of a deleted conversation must not reopen it
await panel2.click('#toggle-history');
await panel2.waitForSelector('.history-row[data-id="conv-stale"]');
await sw.evaluate(async () => {
  const { conversations = [] } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.filter((c) => c.id !== 'conv-stale') });
});
await panel2.click('.history-row[data-id="conv-stale"] .history-item');
await panel2.waitForTimeout(400);
const reopenedStale = await panel2.evaluate(() => ({
  hasOldText: [...document.querySelectorAll('.message')].some((m) => m.textContent.includes('Old stale')),
  staleRowGone: !document.querySelector('.history-row[data-id="conv-stale"]'),
}));
ok('clicking a stale History row of a deleted conversation does not reopen it', !reopenedStale.hasOldText && reopenedStale.staleRowGone, JSON.stringify(reopenedStale));

// Goal 3a: sendFollowUp when conversation is deleted during gatherMaterial must not throw or wedge activeRequest
if (await panel2.$eval('#history-view', (el) => el.hidden)) {
  await panel2.click('#toggle-history');
}
await panel2.waitForSelector('.history-row[data-id="conv-live"] .history-item');
await panel2.click('.history-row[data-id="conv-live"] .history-item');
await panel2.waitForSelector('.message.user');

await panel2.evaluate(() => {
  const rawExec = chrome.scripting.executeScript.bind(chrome.scripting);
  chrome.scripting.executeScript = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return rawExec(...args);
  };
});

await panel2.fill('#prompt', 'Follow-up while deleted');
await panel2.press('#prompt', 'Enter');
await panel2.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });

await sw.evaluate(async () => {
  const { conversations = [] } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.filter((c) => c.id !== 'conv-live') });
});

await panel2.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 }).catch(() => {});
const stillBusy = await panel2.evaluate(() => document.body.classList.contains('busy'));
ok('panel recovers from busy state when conversation is deleted mid-sendFollowUp', !stillBusy, String(stillBusy));

const beforeRecovery = chats().length;
await panel2.fill('#prompt', 'Fresh message after recovery');
await panel2.press('#prompt', 'Enter');
await waitDone(panel2).catch(() => {});
const recoverySent = chats().slice(beforeRecovery).map((e) => JSON.stringify(e.json));
const queueHidden = await panel2.$eval('#queue', (el) => el.hidden);
ok('panel can send subsequent messages instead of queuing forever', recoverySent.some((s) => s.includes('Fresh message after recovery')) && queueHidden, JSON.stringify({ count: recoverySent.length, queueHidden }));

await page2.close();
await page.close();
await context.close();
server.close();
