import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const textOf = async (id) => (await stored()).find((entry) => entry.id === id).messages.find((entry) => entry.role === 'assistant').text;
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
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [chat('conv-two-x', now), chat('conv-two-y', now - 100)]);
const oldY = await addPanel(2);
await open(panel, 'conv-two-x');
await open(oldY.frame, 'conv-two-y');
await tick(panel);
await oldY.frame.evaluate(() => document.querySelector('.task-check').click());

const [newX, newY] = await Promise.all([addPanel(1), addPanel(2)]);
ok('both new panels ask for their claim at the same time', await waitForRequest('conv-two-x') && await waitForRequest('conv-two-y'));
await sleep(1200);
ok('both requests outlive the grace period', await claimRequests('conv-two-x') === 1 && await claimRequests('conv-two-y') === 1);
await releaseHeldRead(panel);

const [gotX, gotY] = await Promise.all([waitMoved(newX.frame, 'conv-two-x'), waitMoved(newY.frame, 'conv-two-y')]);
ok('both claims moved to the new panels', gotX && gotY, JSON.stringify({ gotX, gotY }));
ok('both ticks that were in flight reach storage', (await textOf('conv-two-x')).includes('- [x] alpha') && (await textOf('conv-two-y')).includes('- [x] alpha'), JSON.stringify([await textOf('conv-two-x'), await textOf('conv-two-y')]));

await closeAll(newX.extra, newY.extra, oldY.extra, page);
