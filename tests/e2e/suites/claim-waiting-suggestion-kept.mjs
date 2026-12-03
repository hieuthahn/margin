import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port, chats } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const claimRequests = async (id) => (await sw.evaluate(async () => (await navigator.locks.query()).pending.map((lock) => lock.name))).filter((name) => name === `margin:claim:${id}`).length;
const waitForRequest = async (id) => {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await claimRequests(id) > 0) {
      return true;
    }
    await sleep(50);
  }

  return false;
};
const writable = (frame) => frame.evaluate(() => !document.getElementById('composer').inert && document.getElementById('readonly-bar').hidden);
const waitMoved = async (frame, id, timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await claimRequests(id) === 0 && await writable(frame)) {
      return true;
    }
    await sleep(100);
  }

  return false;
};
const holdNextRead = (frame) => frame.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  window.readHeld = false;
  window.releaseSaveRead = null;
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversations' && !window.readHeld) {
      window.readHeld = true;
      await new Promise((resolve) => {
        window.releaseSaveRead = resolve;
      });
    }

    return rawGet(keys);
  };
});
const suggestion = 'Suggested follow-up while waiting';
const chat = (id, now) => ({
  id,
  title: `Chat ${id}`,
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: `${id}-u0`, role: 'user', text: 'First question', sentAt: now - 500 },
    { id: `${id}-a0`, role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n', suggestions: [suggestion] },
  ],
});
const addPanel = async (tab) => {
  const extra = await context.newPage();
  await extra.goto(`http://localhost:${port}/page`);
  await extra.evaluate((src) => {
    const frame = document.createElement('iframe');
    frame.src = src;
    frame.id = 'crest';
    frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
    document.body.append(frame);
  }, await panelUrl(sw, tab));
  const frame = await (await extra.waitForSelector('#crest')).contentFrame();
  await frame.waitForSelector('.preset');

  return { extra, frame };
};
const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [chat('conv-sg', now)]);
await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-sg"] .history-item');
await panel.waitForSelector('.task-check');
await holdNextRead(panel);
await panel.evaluate(() => document.querySelector('.task-check').click());
await panel.waitForFunction(() => window.readHeld, null, { timeout: 5000 });

const second = await addPanel(1);
ok('the new panel of the same tab asks for the claim', await waitForRequest('conv-sg'));
await second.frame.waitForSelector('.suggestion');
const sentBefore = chats().length;
await second.frame.evaluate(() => document.querySelector('.suggestion').click());
await sleep(600);
ok('the waiting panel sends nothing for the clicked suggestion', chats().length === sentBefore, JSON.stringify(chats().slice(sentBefore).map((entry) => entry.json.messages.at(-1)?.content)));
await sleep(700);
await panel.evaluate(() => window.releaseSaveRead());

ok('the claim moves to the new panel', await waitMoved(second.frame, 'conv-sg'));
const held = await second.frame.evaluate((text) => document.getElementById('prompt').editor.getMarkdown().includes(text), suggestion);
const savedAlready = (await stored()).find((entry) => entry.id === 'conv-sg').messages.some((message) => message.role === 'user' && message.text === suggestion);
ok('the clicked suggestion is kept for the user', held || savedAlready, JSON.stringify({ held, savedAlready }));
if (held) {
  await second.frame.press('#prompt', 'Enter');
}
let saved = false;
for (let tries = 0; tries < 60 && !saved; tries += 1) {
  saved = (await stored()).find((entry) => entry.id === 'conv-sg').messages.some((message) => message.role === 'user' && message.text === suggestion);
  await sleep(250);
}
ok('the suggestion is saved once the panel holds the claim', saved, JSON.stringify((await stored()).find((entry) => entry.id === 'conv-sg').messages.map((message) => message.text)));

await second.extra.close();
await page.close();
await context.close();
server.close();
