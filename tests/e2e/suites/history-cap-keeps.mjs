import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const crowd = (count, pinned) => Array.from({ length: count }, (_, index) => conv({ title: `Crowd ${pinned ? 'pinned' : 'plain'} ${index}`, at: Date.now() - (index + 1) * 60000, pinned }));
const reopenHistory = async () => {
  await panel.click('#new-chat');
  await openHistory(panel);
};
const undoRow = (id) => `.history-undo[data-id="${id}"]`;
const undoText = (id) => panel.$eval(`${undoRow(id)} .history-undo-text`, (element) => element.textContent);

await seed(sw, crowd(300, true));
await panel.fill('#prompt', 'A new chat while 300 chats are pinned');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.error', { timeout: 8000 }).catch(() => null);
const refused = await stored();
ok('a new chat is refused with an error when 300 pinned chats fill the storage', refused.length === 300 && refused.every((entry) => entry.pinned) && /đầy/.test(await panel.$eval('.message.error', (element) => element.textContent).catch(() => '')), `${refused.length}`);
ok('the refused question stays on screen instead of vanishing', (await panel.$$('.message.user')).length === 1);

const plainVictim = conv({ title: 'Plain victim', at: Date.now() - 5000 });
await seed(sw, [...crowd(299, true), plainVictim]);
await reopenHistory();
await panel.hover(`.history-row[data-id="${plainVictim.id}"]`);
await panel.click(`.history-row[data-id="${plainVictim.id}"] .history-delete`);
await panel.waitForSelector(undoRow(plainVictim.id));
await sw.evaluate(async (extra) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: [extra, ...conversations] });
}, conv({ title: 'Pinned meanwhile', at: Date.now() - 1000, pinned: true }));
await panel.click(`${undoRow(plainVictim.id)} .history-undo-button`);
await panel.waitForFunction((selector) => /đầy/.test(document.querySelector(`${selector} .history-undo-text`)?.textContent ?? ''), undoRow(plainVictim.id), { timeout: 10000 }).catch(() => null);
const afterPlain = await stored();
ok('undo of an unpinned chat with 300 pinned chats stored does not report success', afterPlain.length === 300 && !afterPlain.some((entry) => entry.id === plainVictim.id));
ok('the Undo row says why instead of vanishing', /đầy/.test(await undoText(plainVictim.id).catch(() => '')));

const pinnedVictim = conv({ title: 'Pinned victim', at: Date.now() - 5000, pinned: true });
await seed(sw, [...crowd(299, true), pinnedVictim]);
await reopenHistory();
await panel.hover(`.history-row[data-id="${pinnedVictim.id}"]`);
await panel.click(`.history-row[data-id="${pinnedVictim.id}"] .history-delete`);
await panel.waitForSelector(undoRow(pinnedVictim.id));
await sw.evaluate(async (extra) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: [extra, ...conversations] });
}, conv({ title: 'Pinned meanwhile 2', at: Date.now() - 1000, pinned: true }));
await panel.click(`${undoRow(pinnedVictim.id)} .history-undo-button`);
await panel.waitForFunction((selector) => /đầy/.test(document.querySelector(`${selector} .history-undo-text`)?.textContent ?? ''), undoRow(pinnedVictim.id), { timeout: 10000 }).catch(() => null);
const afterPinned = await stored();
ok('undo of a pinned chat never takes the storage past 300 silently', afterPinned.length === 300 && !afterPinned.some((entry) => entry.id === pinnedVictim.id) && /đầy/.test(await undoText(pinnedVictim.id).catch(() => '')));

const roomy = conv({ title: 'Roomy victim', at: Date.now() - 5000 });
const bystander = conv({ title: 'Bystander', at: Date.now() - 9000 });
await seed(sw, [...crowd(299, true), roomy]);
await reopenHistory();
await panel.hover(`.history-row[data-id="${roomy.id}"]`);
await panel.click(`.history-row[data-id="${roomy.id}"] .history-delete`);
await panel.waitForSelector(undoRow(roomy.id));
await sw.evaluate(async (extra) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: [extra, ...conversations] });
}, bystander);
await panel.click(`${undoRow(roomy.id)} .history-undo-button`);
await panel.waitForSelector(`.history-row[data-id="${roomy.id}"]`, { timeout: 5000 }).catch(() => null);
const afterRoomy = await stored();
ok('undo with one slot left keeps the restored chat and drops the older unpinned one', afterRoomy.length === 300 && afterRoomy.some((entry) => entry.id === roomy.id) && !afterRoomy.some((entry) => entry.id === bystander.id), `${afterRoomy.length}`);
const olderVictim = conv({ title: 'Older victim', at: Date.now() - 9000 });
const newer = conv({ title: 'Written after the delete', at: Date.now() - 1000 });
await seed(sw, [...crowd(299, true), olderVictim]);
await reopenHistory();
await panel.hover(`.history-row[data-id="${olderVictim.id}"]`);
await panel.click(`.history-row[data-id="${olderVictim.id}"] .history-delete`);
await panel.waitForSelector(undoRow(olderVictim.id));
await sw.evaluate(async (extra) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: [extra, ...conversations] });
}, newer);
await panel.click(`${undoRow(olderVictim.id)} .history-undo-button`);
await panel.waitForFunction((selector) => /đầy/.test(document.querySelector(`${selector} .history-undo-text`)?.textContent ?? ''), undoRow(olderVictim.id), { timeout: 10000 }).catch(() => null);
const afterNewer = await stored();
ok('undo never drops a chat newer than the restored one and says the storage is full', afterNewer.length === 300 && afterNewer.some((entry) => entry.id === newer.id) && !afterNewer.some((entry) => entry.id === olderVictim.id) && /đầy.*cũ hơn/.test(await undoText(olderVictim.id).catch(() => '')), `${afterNewer.length}`);

const retryVictim = conv({ title: 'Retry victim', at: Date.now() - 5000 });
const retryPinned = crowd(299, true);
await seed(sw, [...retryPinned, retryVictim]);
await reopenHistory();
await panel.hover(`.history-row[data-id="${retryVictim.id}"]`);
await panel.click(`.history-row[data-id="${retryVictim.id}"] .history-delete`);
await panel.waitForSelector(undoRow(retryVictim.id));
await sw.evaluate(async (extra) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: [extra, ...conversations] });
}, conv({ title: 'Pinned meanwhile 3', at: Date.now() - 1000, pinned: true }));
await panel.click(`${undoRow(retryVictim.id)} .history-undo-button`);
const retryRow = undoRow(retryVictim.id);
await panel.waitForFunction((selector) => /đầy/.test(document.querySelector(`${selector} .history-undo-text`)?.textContent ?? ''), retryRow);
ok('a refused Undo row keeps its Undo button for another try', (await panel.$$(`${retryRow} .history-undo-button`)).length === 1);
await sw.evaluate(async (id) => {
  const { conversations } = await chrome.storage.local.get('conversations');
  await chrome.storage.local.set({ conversations: conversations.map((entry) => (entry.id === id ? { ...entry, pinned: false } : entry)) });
}, retryPinned[0].id);
await panel.click(`${retryRow} .history-undo-button`, { timeout: 2000 }).catch(() => null);
await panel.waitForSelector(`.history-row[data-id="${retryVictim.id}"]`, { timeout: 4000 }).catch(() => null);
const afterRetry = await stored();
ok('retrying the Undo after unpinning a chat restores the deleted chat', afterRetry.some((entry) => entry.id === retryVictim.id) && afterRetry.length === 300, `${afterRetry.length}`);
await context.close(); server.close();
