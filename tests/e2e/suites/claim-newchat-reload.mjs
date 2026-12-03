import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-reload',
  title: 'Reload chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'rl-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'rl-a0', role: 'assistant', text: 'First reply' },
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
  await frame.click('.history-row[data-id="conv-reload"] .history-item');
  await frame.waitForSelector('.message.user');
}

await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    if (keys === 'conversations') {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    return rawGet(keys);
  };
});

await panel2.click('#claim-here');
await panel.waitForFunction(() => document.body.classList.contains('read-only'), null, { timeout: 10000 });
await panel.click('#new-chat');
await panel.waitForTimeout(3000);

const first = await panel.evaluate(() => ({
  inert: document.getElementById('composer').inert,
  bar: !document.getElementById('readonly-bar').hidden,
  messages: document.querySelectorAll('.message').length,
}));
ok('a new chat pressed during the post-yield reload stays an empty new chat', first.messages === 0, JSON.stringify(first));
ok('the new chat is writable', !first.inert && !first.bar, JSON.stringify(first));

const locks = await sw.evaluate(async () => (await navigator.locks.query()).held.filter((lock) => lock.name === 'margin:claim:conv-reload').length);
ok('exactly one panel holds the old conversation lock', locks === 1, String(locks));

await page2.close();
await page.close();
await context.close();
server.close();
