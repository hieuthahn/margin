import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const state = (frame) => frame.evaluate(() => ({ inert: document.getElementById('composer').inert, bar: !document.getElementById('readonly-bar').hidden, waiting: document.getElementById('claim-here').disabled }));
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
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-contend',
  title: 'Contended chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'ct-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'ct-a0', role: 'assistant', text: 'First reply' },
  ],
}]);

const second = await addPanel(2);
const third = await addPanel(3);
for (const frame of [panel, second.frame, third.frame]) {
  await frame.click('#toggle-history');
  await frame.click('.history-row[data-id="conv-contend"] .history-item');
  await frame.waitForSelector('.message.user');
}

await panel.fill('#prompt', 'Question that keeps the writer busy');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await second.frame.click('#claim-here');
await third.frame.click('#claim-here');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 25000 });
await page.waitForTimeout(4000);

const states = [await state(panel), await state(second.frame), await state(third.frame)];
const writers = states.filter((entry) => !entry.inert && !entry.bar).length;
const stuck = states.filter((entry) => entry.inert && entry.waiting).length;
ok('two panels asking at once end with exactly one writer', writers === 1, JSON.stringify(states));
ok('no panel waits forever after the other one took the claim', stuck === 0, JSON.stringify(states));

await second.extra.close();
await third.extra.close();
await page.close();
await context.close();
server.close();
