import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port, chats } = await setup({ model: 'm-a' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-pending',
  title: 'Pending chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'pd-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'pd-a0', role: 'assistant', text: 'First reply' },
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
  await frame.click('.history-row[data-id="conv-pending"] .history-item');
  await frame.waitForSelector('.message.user');
}

await panel.evaluate(() => {
  const rawText = Blob.prototype.text;
  Blob.prototype.text = async function delayedText () {
    const value = await rawText.call(this);
    if (value.includes('SLOW-HANDOFF-FILE')) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    return value;
  };
});

const before = chats().length;
await panel.locator('#attach-input').setInputFiles({ name: 'slow.txt', mimeType: 'text/plain', buffer: Buffer.from('SLOW-HANDOFF-FILE') });
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Pending question');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(200);
await panel2.click('#claim-here');

const handedOver = await panel2.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 20000 }).then(() => true, () => false);
await panel.waitForFunction(() => document.getElementById('composer').inert && !document.body.classList.contains('busy'), null, { timeout: 15000 });
ok('the claim moves to the asking panel once the pending turn is sent', handedOver);

const saved = (await stored()).find((entry) => entry.id === 'conv-pending');
const shape = saved.messages.map((message) => message.role);
ok('the pending turn is sent and saved before the handoff', JSON.stringify(shape) === JSON.stringify(['user', 'assistant', 'user', 'assistant']) && saved.messages[2].text === 'Pending question', JSON.stringify(saved.messages.map((message) => message.text.slice(0, 30))));
const sent = chats().slice(before).map((entry) => JSON.stringify(entry.json));
ok('the slow file reaches the model with the question', sent.length === 1 && sent[0].includes('SLOW-HANDOFF-FILE') && sent[0].includes('Pending question'), JSON.stringify({ count: sent.length }));
const texts = await panel2.$$eval('.message.user', (nodes) => nodes.map((node) => node.textContent.trim()));
ok('the new writer shows the pending turn', texts.some((text) => text.includes('Pending question')), JSON.stringify(texts));

await page2.close();
await page.close();
await context.close();
server.close();
