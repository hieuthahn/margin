import { requestsArrived, setup, ok } from '../harness.mjs';

const { context, sw, panel, server, port, chats } = await setup({ model: 'm-a' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const waitReplies = (count) => panel.waitForFunction((wanted) => document.querySelectorAll('.message.assistant .reply-actions').length >= wanted && !document.body.classList.contains('busy'), count, { timeout: 25000 });

await panel.evaluate(() => {
  const rawText = Blob.prototype.text;
  Blob.prototype.text = async function delayedText () {
    const value = await rawText.call(this);
    const delay = value.includes('FAST-DUP-1') ? 100 : 500;
    await new Promise((resolve) => setTimeout(resolve, delay));
    return value;
  };
});

// Goal 1a: New chat cancels a pending submit waiting on a file read
const beforeNew = chats().length;
await panel.locator('#attach-input').setInputFiles({
  name: 'old.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('OLD-PENDING-1'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Old pending question');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(50);
await panel.click('#new-chat');
await panel.waitForTimeout(700);
ok('New chat cancels pending submit waiting on file read', chats().length === beforeNew && (await panel.$$('.message.user')).length === 0, JSON.stringify({ sent: chats().length - beforeNew, users: (await panel.$$('.message.user')).length }));

const beforeFresh = chats().length;
await panel.fill('#prompt', 'Fresh question');
await panel.press('#prompt', 'Enter');
await waitReplies(1);
const freshBody = JSON.stringify(chats().slice(beforeFresh).at(-1)?.json.messages.at(-1)?.content ?? '');
ok('New chat does not carry cancelled pending file into next message', freshBody.includes('Fresh question') && !freshBody.includes('OLD-PENDING-1'), freshBody.slice(0, 200));

// Goal 1b: Opening another conversation cancels a pending submit
const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-target',
  title: 'Target chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { role: 'user', text: 'Target question', sentAt: now - 500 },
    { role: 'assistant', text: 'Target reply' },
  ],
}]);

await panel.click('#new-chat');
const beforeSwitch = chats().length;
await panel.locator('#attach-input').setInputFiles({
  name: 'old2.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('OLD-PENDING-2'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Should not enter target');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(50);
await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-target"]');
await panel.click('.history-row[data-id="conv-target"] .history-item');
await panel.waitForTimeout(700);
const targetConv = (await stored()).find((c) => c.id === 'conv-target');
ok('Opening another conversation cancels pending submit', chats().length === beforeSwitch && targetConv?.messages.length === 2, JSON.stringify({ sent: chats().length - beforeSwitch, count: targetConv?.messages.length }));

// Goal 1c: Stop cancels a pending submit while another reply is streaming
await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: 'slow', models: ['slow'] })) })));
await panel.click('#new-chat');
const beforeStop = chats().length;
await panel.fill('#prompt', 'Streaming turn');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await requestsArrived(chats, beforeStop + 1);
await panel.locator('#attach-input').setInputFiles({
  name: 'stopped.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('STOPPED-PENDING-3'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Queued while reading');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(50);
await panel.click('#send');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(700);
const sentDuringStop = chats().slice(beforeStop).map((e) => JSON.stringify(e.json));
ok('Stop cancels pending submit waiting on file read', sentDuringStop.length === 1 && !sentDuringStop.some((s) => s.includes('Queued while reading') || s.includes('STOPPED-PENDING-3')), JSON.stringify({ count: sentDuringStop.length }));

// Goal 2: Resolved file inherits placeholder claimed state so has-draft stays false mid-send
await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: 'm-a', models: ['m-a'] })) })));
await panel.click('#new-chat');
const beforeDual = chats().length;
await panel.locator('#attach-input').setInputFiles([
  { name: 'fast.txt', mimeType: 'text/plain', buffer: Buffer.from('FAST-DUP-1') },
  { name: 'slow.txt', mimeType: 'text/plain', buffer: Buffer.from('SLOW-DUP-2') },
]);
await panel.waitForFunction(() => document.querySelectorAll('.context-chip.is-loading').length === 2);
await panel.fill('#prompt', 'First with both files');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(250);
const hasDraftMidSend = await panel.evaluate(() => document.body.classList.contains('has-draft'));
ok('resolved file stays claimed while sibling file is still reading', hasDraftMidSend === false, String(hasDraftMidSend));

await panel.fill('#prompt', 'Second without files');
await panel.press('#prompt', 'Enter');
await waitReplies(2);
const dualSent = chats().slice(beforeDual).map((e) => JSON.stringify(e.json.messages.at(-1)?.content ?? ''));
ok('second submit during sibling read does not steal or duplicate resolved file', dualSent.length === 2 && dualSent[0].includes('FAST-DUP-1') && dualSent[0].includes('SLOW-DUP-2') && dualSent[1].includes('Second without files') && !dualSent[1].includes('FAST-DUP-1'), JSON.stringify(dualSent.map((s) => s.slice(0, 120))));

await context.close();
server.close();
