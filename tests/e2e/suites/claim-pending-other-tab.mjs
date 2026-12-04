import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const textOf = async (id) => (await stored()).find((entry) => entry.id === id).messages.find((entry) => entry.role === 'assistant').text;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const claimRequests = async (id) => (await sw.evaluate(async () => (await navigator.locks.query()).pending.map((lock) => lock.name))).filter((name) => name === `margin:claim:${id}`).length;
const waitForRequests = async (id, count, timeout) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await claimRequests(id) >= count) {
      return true;
    }
    await sleep(15);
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
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [chat('conv-ot', now), chat('conv-ot-z', now - 100)]);
const sameTab = await addPanel(1);
const otherTab = await addPanel(2);
await sameTab.frame.click('#toggle-history');
await sameTab.frame.click('.history-row[data-id="conv-ot-z"] .history-item');
await sameTab.frame.waitForFunction(() => document.querySelectorAll('.message').length > 0);
await open(panel, 'conv-ot');
await tick(panel);

const row = '.history-row[data-id="conv-ot"] .history-item';
await otherTab.frame.click('#toggle-history');
await sameTab.frame.click('#toggle-history');
await otherTab.frame.click(row);
ok('the panel of the other tab asks for the claim first', await waitForRequests('conv-ot', 1, 400));
await sameTab.extra.bringToFront();
await sameTab.frame.click(row);
ok('both requests are pending at the same time', await waitForRequests('conv-ot', 2, 400));
await sleep(1200);
ok('only the panel of the same page tab still waits for the claim', await claimRequests('conv-ot') === 1, String(await claimRequests('conv-ot')));
await releaseHeldRead(panel);

ok('the panel of the same page tab gets the claim', await waitMoved(sameTab.frame, 'conv-ot'));
ok('the panel of the other tab stays read-only', !await writable(otherTab.frame));
ok('the tick that was in flight reaches storage', (await textOf('conv-ot')).includes('- [x] alpha'), await textOf('conv-ot'));

await closeAll(sameTab.extra, otherTab.extra, page);
