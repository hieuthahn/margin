import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const chat = conv({ title: 'Stale list chat', at: Date.now() - 5000 });
await seed(sw, [chat]);
await openHistory(panel);
await sw.evaluate(async (older) => {
  const newer = {
    ...older,
    rev: 5,
    pinned: true,
    updatedAt: Date.now(),
    messages: [...older.messages, { role: 'user', text: 'Later question' }, { role: 'assistant', text: 'Later reply' }],
  };
  await chrome.storage.local.set({ conversations: [newer] });
}, chat);
await panel.hover(`.history-row[data-id="${chat.id}"]`);
await panel.click(`.history-row[data-id="${chat.id}"] .history-delete`);
await panel.waitForSelector('.history-undo');
await panel.click('.history-undo-button');
await panel.waitForSelector(`.history-row[data-id="${chat.id}"]`, { timeout: 4000 }).catch(() => null);
const [back] = await stored();
ok('Undo from a stale list restores every message as it was when deleted', back?.messages.length === 4 && back.rev === 5, JSON.stringify(back?.messages.length));
ok('Undo from a stale list keeps a pin set in another panel', back?.pinned === true);
await context.close(); server.close();
