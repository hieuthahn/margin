import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const tombstones = () => sw.evaluate(async () => (await chrome.storage.local.get('conversationTombstones')).conversationTombstones ?? []);
const crowd = (count) => Array.from({ length: count }, (_, index) => conv({ title: `Crowd ${index}`, at: Date.now() - (index + 1) * 60000, pinned: true }));
const undoRow = (id) => `.history-undo[data-id="${id}"]`;
const reopenHistory = async () => {
  await panel.click('#new-chat');
  await openHistory(panel);
};
const removeRow = async (id) => {
  await panel.hover(`.history-row[data-id="${id}"]`);
  await panel.click(`.history-row[data-id="${id}"] .history-delete`);
  await panel.waitForSelector(undoRow(id));
};
const holdUndoButton = (id) => panel.evaluate((rowId) => {
  globalThis.heldUndo = document.querySelector(`.history-undo[data-id="${rowId}"] button`);
}, id);
const clickHeldUndo = (times = 1) => panel.evaluate((count) => {
  for (let index = 0; index < count; index++) {
    globalThis.heldUndo.click();
  }
}, times);

const victim = conv({ title: 'Stale undo victim', at: Date.now() - 5000 });
await seed(sw, [victim]);
await openHistory(panel);
await removeRow(victim.id);
await holdUndoButton(victim.id);
const newer = { ...victim, rev: 7, updatedAt: Date.now(), messages: [...victim.messages, { role: 'user', text: 'Newer question' }] };
await seed(sw, [newer]);
await panel.waitForSelector(`.history-row[data-id="${victim.id}"]`);
await removeRow(victim.id);
await clickHeldUndo();
await panel.waitForTimeout(600);
ok('a stale Undo button never brings back the older record after the chat was restored and deleted again', (await stored()).length === 0, JSON.stringify((await stored()).map((entry) => entry.rev)));
const liveButtons = await panel.$$(`${undoRow(victim.id)} .history-undo-button`);
ok('the live Undo row of the newer delete survives a stale click', liveButtons.length === 1);
if (liveButtons.length === 1) {
  await liveButtons[0].click();
  await panel.waitForSelector(`.history-row[data-id="${victim.id}"]`, { timeout: 4000 }).catch(() => null);
}
const live = (await stored()).find((entry) => entry.id === victim.id);
ok('the live Undo restores the newer record, not the older one', live?.rev === 7 && live.messages.length === 3, JSON.stringify(live?.messages.length));

const twice = conv({ title: 'Double click victim', at: Date.now() - 4000 });
await seed(sw, [twice]);
await reopenHistory();
await removeRow(twice.id);
await holdUndoButton(twice.id);
await clickHeldUndo(2);
await panel.waitForSelector(`.history-row[data-id="${twice.id}"]`, { timeout: 4000 }).catch(() => null);
ok('a double click on Undo restores the chat once', (await stored()).filter((entry) => entry.id === twice.id).length === 1);
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForTimeout(300);
await clickHeldUndo();
await panel.waitForTimeout(600);
ok('a click on the same Undo button after the restore cannot restore the chat again', (await stored()).length === 0);

const pinnedCrowd = crowd(299);
const capVictim = conv({ title: 'Cap victim', at: Date.now() - 5000 });
await seed(sw, [...pinnedCrowd, capVictim]);
await reopenHistory();
await panel.hover(`.history-row[data-id="${capVictim.id}"]`);
await panel.click(`.history-row[data-id="${capVictim.id}"] .history-delete`);
await panel.waitForSelector(undoRow(capVictim.id));
const deletedBy = Date.now();
await sw.evaluate(async (extra) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: [extra, ...conversations] });
}, conv({ title: 'Pinned meanwhile', at: Date.now() - 1000, pinned: true }));
await panel.waitForTimeout(Math.max(0, deletedBy + 6000 - Date.now()));
await panel.click(`${undoRow(capVictim.id)} .history-undo-button`);
await panel.waitForFunction((selector) => /đầy/.test(document.querySelector(`${selector} .history-undo-text`)?.textContent ?? ''), undoRow(capVictim.id));
await holdUndoButton(capVictim.id);
await sw.evaluate(async (id) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.map((entry) => (entry.id === id ? { ...entry, pinned: false } : entry)) });
}, pinnedCrowd[0].id);
await panel.waitForTimeout(Math.max(0, deletedBy + 9000 - Date.now()));
const showsUndo = (await panel.$$(`${undoRow(capVictim.id)} .history-undo-button`)).length;
if (showsUndo) {
  await panel.click(`${undoRow(capVictim.id)} .history-undo-button`);
}
await clickHeldUndo();
await panel.waitForTimeout(600);
ok('a refused Undo at the cap cannot restore 8 seconds after the delete, even after unpinning', !(await stored()).some((entry) => entry.id === capVictim.id), `button shown=${showsUndo}`);

const first = conv({ title: 'Pruned first', at: Date.now() - 3000 });
const second = conv({ title: 'Pruned second', at: Date.now() - 2000 });
await seed(sw, [first, second]);
await reopenHistory();
await removeRow(first.id);
const firstTokens = await tombstones();
ok('a delete records one tombstone with the stored record', firstTokens.length === 1 && firstTokens[0].id === first.id && typeof firstTokens[0].token === 'string' && firstTokens[0].conversation?.title === 'Pruned first');
await panel.waitForTimeout(8300);
await removeRow(second.id);
const afterPrune = await tombstones();
ok('an expired tombstone is pruned on the next delete', afterPrune.length === 1 && afterPrune[0].id === second.id, JSON.stringify(afterPrune.map((entry) => entry.id)));

const waitDone = () => panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
const pinGone = conv({ title: 'Pin prune gone', at: Date.now() - 3000 });
const pinKept = conv({ title: 'Pin prune kept', at: Date.now() - 2000 });
await seed(sw, [pinGone, pinKept]);
await reopenHistory();
await removeRow(pinGone.id);
await panel.waitForTimeout(8300);
await panel.hover(`.history-row[data-id="${pinKept.id}"]`);
await panel.click(`.history-row[data-id="${pinKept.id}"] .history-pin`);
await panel.waitForFunction((id) => document.querySelector(`.history-row[data-id="${id}"] .history-pin`)?.getAttribute('aria-pressed') === 'true', pinKept.id);
ok('an expired tombstone is pruned when a pin is the next write', (await tombstones()).length === 0, JSON.stringify((await tombstones()).map((entry) => entry.id)));

const saveGone = conv({ title: 'Save prune gone', at: Date.now() - 3000 });
await seed(sw, [saveGone]);
await reopenHistory();
await removeRow(saveGone.id);
await panel.waitForTimeout(8300);
await panel.click('#new-chat');
await panel.fill('#prompt', 'A question after the Undo window closed');
await panel.press('#prompt', 'Enter');
await waitDone();
ok('an expired tombstone is pruned when a saved turn is the next write', (await tombstones()).length === 0, JSON.stringify((await tombstones()).map((entry) => entry.id)));

await context.close(); server.close();
