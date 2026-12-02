import { setup, ok } from '../harness.mjs';

const { context, page, panel, server, sw, port } = await setup();
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const now = Date.now() - 5000;
const seed = {
  id: 'conv-undo',
  title: 'Undo chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'un-u0', role: 'user', text: 'Question', sentAt: now - 500 },
    { id: 'un-a0', role: 'assistant', text: 'Reply' },
  ],
};
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [seed]);
await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-undo"]');
await panel.click('.history-row[data-id="conv-undo"] .history-delete');
await panel.waitForSelector('.history-undo');
await panel.evaluate(() => {
  globalThis.heldUndo = document.querySelector('.history-undo button');
});

await sw.evaluate(async (seedConversation) => {
  const newer = { ...seedConversation, rev: 7, updatedAt: Date.now(), messages: [...seedConversation.messages, { id: 'un-u1', role: 'user', text: 'Newer question' }, { id: 'un-a1', role: 'assistant', text: 'Newer reply' }] };
  await chrome.storage.local.set({ conversations: [newer] });
}, seed);
await panel.waitForTimeout(500);
const undoButtons = await panel.$$('.history-undo button');
ok('the Undo button is gone once its chat reappears in storage', undoButtons.length === 0, `buttons=${undoButtons.length}`);
await panel.evaluate(() => globalThis.heldUndo.click());
await panel.waitForTimeout(500);
const after = (await stored()).find((entry) => entry.id === 'conv-undo');
ok('undoing a delete does not overwrite a newer conversation with the same id', after?.messages.length === 4 && after.rev === 7, JSON.stringify(after?.messages.map((message) => message.id)));

const second = { ...seed, id: 'conv-undo-2', title: 'Undo chat two' };
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [second]);
await panel.click('#toggle-history');
await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-undo-2"]');
await panel.click('.history-row[data-id="conv-undo-2"] .history-delete');
await panel.waitForSelector('.history-undo');
await sw.evaluate(async (older) => {
  await chrome.storage.local.set({ conversations: [{ ...older, rev: 9, updatedAt: Date.now(), messages: [...older.messages, { id: 'un2-u1', role: 'user', text: 'Restored elsewhere' }] }] });
}, second);
await panel.waitForTimeout(300);
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForTimeout(300);
const undoLeft = await panel.$$eval('.history-undo-button', (buttons) => buttons.length);
if (undoLeft) {
  await panel.click('.history-undo-button');
  await panel.waitForTimeout(500);
}
ok('an Undo never brings back the delete-time copy of a chat that was restored and changed elsewhere', undoLeft === 0 && !(await stored()).some((entry) => entry.id === 'conv-undo-2'), `buttons=${undoLeft}`);

await page.close();
await context.close();
server.close();
