import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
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
const releaseHeldRead = (frame) => frame.evaluate(() => window.releaseSaveRead());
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
    { id: `${id}-a0`, role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n' },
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
const open = async (frame, id) => {
  await frame.click('#toggle-history');
  await frame.click(`.history-row[data-id="${id}"] .history-item`);
  await frame.waitForSelector('.task-check');
};
const tick = async (frame) => {
  await holdNextRead(frame);
  await frame.evaluate(() => document.querySelector('.task-check').click());
  await frame.waitForFunction(() => window.readHeld, null, { timeout: 5000 });
};
const closeAll = async (...pages) => {
  for (const extra of pages) {
    await extra.close();
  }
  await context.close();
  server.close();
};
const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [chat('conv-sb', now)]);
await open(panel, 'conv-sb');
await tick(panel);

const second = await addPanel(1);
ok('the new panel of the same tab asks for the claim', await waitForRequest('conv-sb'));
const typed = 'Question typed while waiting';
await second.frame.fill('#prompt', typed);
await second.frame.press('#prompt', 'Enter');
await sleep(600);
const kept = await second.frame.evaluate(() => {
  const input = document.getElementById('prompt');

  return (input.value ?? input.textContent ?? '').includes('Question typed while waiting');
});
ok('the waiting panel keeps the text it could not send', kept);
const shown = await second.frame.evaluate(() => [...document.querySelectorAll('.message.user')].map((node) => node.textContent.trim()));
ok('the waiting panel shows no sent question', !shown.some((text) => text.includes(typed)), JSON.stringify(shown));
await sleep(700);
await releaseHeldRead(panel);

ok('the claim moves to the new panel', await waitMoved(second.frame, 'conv-sb'));
ok('the old panel is read-only afterwards', !await writable(panel));
await second.frame.press('#prompt', 'Enter');
let saved = false;
for (let tries = 0; tries < 60 && !saved; tries += 1) {
  saved = (await stored()).find((entry) => entry.id === 'conv-sb').messages.some((message) => message.role === 'user' && message.text === typed);
  await sleep(250);
}
ok('the claiming panel saves its next turn', saved, JSON.stringify((await stored()).find((entry) => entry.id === 'conv-sb').messages.map((message) => message.text)));

await closeAll(second.extra, page);
