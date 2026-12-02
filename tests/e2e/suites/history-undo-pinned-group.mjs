import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const victim = conv({ title: 'Pinned elsewhere', at: Date.now() - 1000 });
await seed(sw, [victim, conv({ title: 'Bystander', at: Date.now() - 2000 })]);
await openHistory(panel);
await sw.evaluate(async (id) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.map((entry) => (entry.id === id ? { ...entry, pinned: true } : entry)) });
}, victim.id);
await panel.hover(`.history-row[data-id="${victim.id}"]`);
await panel.click(`.history-row[data-id="${victim.id}"] .history-delete`);
await panel.waitForSelector(`.history-undo[data-id="${victim.id}"]`);
const heading = await panel.$eval(`.history-undo[data-id="${victim.id}"]`, (row) => {
  let node = row.previousElementSibling;
  while (node && !node.classList.contains('history-group')) {
    node = node.previousElementSibling;
  }

  return node?.querySelector('.history-group-name').textContent;
});
ok('an Undo row sits in the pinned group when another panel pinned the chat before it was deleted', heading === 'Đã ghim', String(heading));
await context.close(); server.close();
