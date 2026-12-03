import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'm-a' });

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-ends',
  title: 'Pending ends chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'en-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'en-a0', role: 'assistant', text: 'First reply' },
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
  await frame.click('.history-row[data-id="conv-ends"] .history-item');
  await frame.waitForSelector('.message.user');
  await frame.evaluate(() => {
    const rawText = Blob.prototype.text;
    Blob.prototype.text = async function delayedText () {
      const value = await rawText.call(this);
      if (value.includes('PENDING-END-')) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      if (value.includes('PENDING-END-BROKEN')) {
        throw new Error('unreadable');
      }

      return value;
    };
  });
}

const round = async (label, writer, other, content, question, finish) => {
  await writer.locator('#attach-input').setInputFiles({ name: 'pending.txt', mimeType: 'text/plain', buffer: Buffer.from(content) });
  await writer.waitForSelector('.context-chip.is-loading');
  if (question) {
    await writer.fill('#prompt', question);
  }
  await writer.press('#prompt', 'Enter');
  await writer.waitForTimeout(200);
  await other.click('#claim-here');
  await finish(writer);
  const handedOver = await other.waitForFunction(() => !document.getElementById('composer').inert, null, { timeout: 15000 }).then(() => true, () => false);
  ok(label, handedOver);
};

await round('the claim moves on when Stop cancels the waiting turn', panel, panel2, 'PENDING-END-STOP', 'Pending question', (writer) => writer.click('#send'));
await round('the claim moves on when the waiting turn ends with nothing to send', panel2, panel, 'PENDING-END-BROKEN', '', async () => {});

await page2.close();
await page.close();
await context.close();
server.close();
