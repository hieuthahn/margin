import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const textOf = async (id) => (await stored()).find((entry) => entry.id === id).messages.find((entry) => entry.role === 'assistant').text;
const inert = (frame) => frame.evaluate(() => document.getElementById('composer').inert);
const holdNextRead = (frame) => frame.evaluate(() => {
  const rawGet = window.rawGet ?? chrome.storage.local.get.bind(chrome.storage.local);
  window.rawGet = rawGet;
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
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [chat('conv-two-a', now), chat('conv-two-b', now - 100)]);
const second = await addPanel(2);
await open(panel, 'conv-two-a');
await open(second.frame, 'conv-two-a');

await tick(panel);
await second.frame.click('#claim-here');
await panel.waitForTimeout(800);
await releaseHeldRead(panel);
await second.frame.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 15000 });
ok('the first chat is handed over with its tick saved', (await textOf('conv-two-a')).includes('- [x] alpha'), await textOf('conv-two-a'));

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-two-b"] .history-item');
await panel.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 10000 });
await second.frame.click('#toggle-history');
await second.frame.click('.history-row[data-id="conv-two-b"] .history-item');
await second.frame.waitForFunction(() => !document.getElementById('readonly-bar').hidden, null, { timeout: 5000 });
await panel.waitForSelector('.task-check');
await tick(panel);
await second.frame.click('#claim-here');
await panel.waitForTimeout(1000);
ok('the second hand-off waits for its own pending save', await inert(second.frame));
await releaseHeldRead(panel);
const handedOver = await second.frame.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 15000 }).then(() => true, () => false);
ok('the second chat is handed over too', handedOver);
ok('the second chat keeps its tick', (await textOf('conv-two-b')).includes('- [x] alpha'), await textOf('conv-two-b'));

await closeAll(second.extra, page);
