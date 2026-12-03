import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-savefail',
  title: 'Save failure chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'sv-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'sv-a0', role: 'assistant', text: 'First reply' },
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
  await frame.click('.history-row[data-id="conv-savefail"] .history-item');
  await frame.waitForSelector('.message.user');
}

await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let failed = false;
  window.failFirstSave = null;
  chrome.storage.local.set = async (items) => {
    if (!failed && items.conversations) {
      failed = true;
      await new Promise((resolve) => {
        window.failFirstSave = resolve;
      });
      throw new Error('QUOTA_BYTES quota exceeded');
    }

    return rawSet(items);
  };
});

await panel.fill('#prompt', 'Running question');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => window.failFirstSave !== null, null, { timeout: 10000 });
await panel.fill('#prompt', 'Queued question');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.queued');
await panel2.click('#claim-here');
await panel.waitForTimeout(1000);
await panel.evaluate(() => window.failFirstSave());

const handedOver = await panel2.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 15000 }).then(() => true, () => false);
await panel.waitForTimeout(500);
ok('the claim moves to the asking panel after the first save failed', handedOver);
const queued = await panel.evaluate(() => document.querySelectorAll('.queued').length);
ok('the old writer does not keep a stranded queue', queued === 0, String(queued));
const idle = await panel.evaluate(() => ({ busy: document.body.classList.contains('busy'), inert: document.getElementById('composer').inert }));
ok('the old writer is idle and read-only', !idle.busy && idle.inert, JSON.stringify(idle));
const saved = (await stored()).find((entry) => entry.id === 'conv-savefail');
ok('the failed question left no half-saved turn', !saved.messages.some((message) => message.text === 'Running question'), JSON.stringify(saved.messages.map((message) => message.text)));

await page2.close();
await page.close();
await context.close();
server.close();
