import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const state = (frame) => frame.evaluate(() => ({ inert: document.getElementById('composer').inert, bar: !document.getElementById('readonly-bar').hidden }));

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-lock',
  title: 'Lock chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'lk-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'lk-a0', role: 'assistant', text: 'First reply' },
  ],
}]);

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

for (const frame of [panel, panel2]) {
  await frame.click('#toggle-history');
  await frame.click('.history-row[data-id="conv-lock"] .history-item');
  await frame.waitForSelector('.message.user');
}

await panel2.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversations') {
      await new Promise((resolve) => setTimeout(resolve, 800));
    }

    return rawGet(keys);
  };
});

await panel2.click('#claim-here');
await panel.waitForFunction(() => document.getElementById('composer').inert, null, { timeout: 5000 });
await panel.click('#claim-here');
await page.waitForTimeout(2500);

const first = await state(panel);
const second = await state(panel2);
ok('the panel that asked last writes the conversation', !first.inert && !first.bar, JSON.stringify(first));
ok('the panel that lost the lock stays read-only', second.inert && second.bar, JSON.stringify(second));

await page2.close();
await page.close();
await context.close();
server.close();
