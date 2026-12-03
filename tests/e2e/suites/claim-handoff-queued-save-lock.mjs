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
const holdEveryRead = (frame) => frame.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  window.heldReads = 0;
  const gate = new Promise((resolve) => {
    window.releaseSaveRead = resolve;
  });
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversations') {
      window.heldReads += 1;
      await gate;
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
const tickTwice = async (frame) => {
  await holdEveryRead(frame);
  await frame.evaluate(() => document.querySelectorAll('.task-check')[0].click());
  await frame.waitForFunction(() => window.heldReads >= 1, null, { timeout: 5000 });
  await frame.evaluate(() => document.querySelectorAll('.task-check')[1].click());
  await sleep(300);
};
const userTexts = async (id) => (await stored()).find((entry) => entry.id === id)?.messages.filter((message) => message.role === 'user').map((message) => message.text) ?? [];
const waitSaved = async (id, text, timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if ((await userTexts(id)).includes(text)) {
      return true;
    }
    await sleep(250);
  }

  return false;
};
const closeAll = async (...pages) => {
  for (const extra of pages) {
    await extra.close();
  }
  await context.close();
  server.close();
};
const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [chat('conv-ls', now)]);
await open(panel, 'conv-ls');
await tickTwice(panel);

const second = await addPanel(1);
ok('the new panel of the same tab asks for the claim', await waitForRequest('conv-ls'));
ok('the new panel takes the claim while the old save still hangs', await waitMoved(second.frame, 'conv-ls', 10000));
const typed = 'Sent by the new writer while two old saves hang';
await second.frame.fill('#prompt', typed);
await second.frame.press('#prompt', 'Enter');
ok('the new writer saves its turn while a second queued save of the old writer hangs', await waitSaved('conv-ls', typed), JSON.stringify(await userTexts('conv-ls')));
await releaseHeldRead(panel);
await sleep(1000);
ok('the late save of the old writer leaves the new turn in storage', (await userTexts('conv-ls')).includes(typed), JSON.stringify(await userTexts('conv-ls')));

await closeAll(second.extra, page);
