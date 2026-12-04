/*
This oracle owns the history store's promise that a delete can be undone for 8000 ms and that storage never holds
more than 300 chats. It owns `removeConversation`, `restoreConversation` and the cap in `saveConversation` in
`src/history-store.js`, checked on every call's result, on every chat list the call writes, and on the stored chats
and tombstones after it.

```js
restoreConversation(token)                   // → { ok: true }, the same chat back, within 8000 ms
restoreConversation(token)                   // → { ok: false, reason: 'unknown' } once used
restoreConversation(tokenOfChatStoredAgain)  // → { ok: false, reason: 'exists' }
setPinned(otherId, true)                     // 8000 ms after a delete: its tombstone leaves storage
saveConversation(newChat)                    // → { ok: false, reason: 'full' } when 300 pinned chats leave no room
restoreConversation(token)                   // → { ok: true }, dropping the oldest other unpinned chat at 300
restoreConversation(token)                   // → { ok: false, reason: 'full' } when that chat is newer than the deleted one
```

Which chat does an Undo drop when storage is full? The oldest unpinned one, as a new save would, but only when it is
older than the chat the Undo brings back: an Undo never pushes out a chat the user wrote after the delete. When the
pinned chats leave no room, or the only chat to drop is newer, it answers `full` and keeps its token, so unpinning a
chat and pressing Undo again still works.

The laws, from the JSDoc of `src/history-store.js` and its e2e suites:
- undo window: for every delete, its token brings back exactly the deleted chat once, before 8000 ms pass; at 8000 ms
  or later it answers `expired` while its tombstone is stored and `unknown` once it is gone; a used or unknown token
  answers `unknown`; a token whose chat storage holds again answers `exists` and is spent. Every write of storage
  drops the tombstones whose window has closed (`tests/e2e/suites/history-undo-tombstone.mjs`, "pruned when a pin is
  the next write", "... a saved turn", "... on the next delete").
- storage cap: storage never holds more than 300 chats; a save or an Undo keeps every pinned chat and the chat it
  writes, drops only the oldest other unpinned chats, and refuses `full`, keeping the token, when the pinned chats
  leave no room. An Undo also refuses `full` when it would drop a chat newer than the one it restores (decision by
  Hieu Thanh, GitHub hieuthahn, 2026-12-04) (`tests/e2e/suites/history-cap-keeps.mjs`, "undo with one slot left keeps the restored chat and drops
  the older unpinned one", "retrying the Undo after unpinning a chat restores the deleted chat").

The model in `history-store-model.mjs` and the driver in `history-store-harness.mjs` are shared with the save oracle.

Limits: one panel only. The cross-panel claim and Web Locks are off; another panel appears only as a direct storage
write. The background tombstone sweeper and `discardConversation` belong to other contracts.
*/
import { oracleProperty } from '@tanstack/oracles';
import { LAWS } from './history-store-model.mjs';
import { act, corrupt, okInstead, resultIs, shared, story } from './history-store-harness.mjs';

const constructed = [
  story('undo window', ['undo restored'], 3, 'none', [act('remove'), act('tick', 0, 1), act('restore')]),
  story('undo expired', ['undo expired'], 3, 'none', [act('remove'), act('tick', 0, 2), act('restore')]),
  story('undo keeps others', ['undo restored'], 3, 'none', [act('remove'), act('remove', 1), act('restore')]),
  story('undo reused', ['undo unknown'], 3, 'none', [act('remove'), act('restore'), act('restore')]),
  story('undo exists', ['undo exists'], 3, 'none', [act('remove'), act('revive'), act('restore')]),
  story('pruned by pin', ['tombstone pruned'], 3, 'none', [act('remove'), act('tick', 0, 2), act('pin', 1)]),
  story('pruned by save', ['tombstone pruned'], 3, 'none', [act('remove'), act('create'), act('edit'), act('tick', 0, 2), act('save')]),
  story('cap evicts', ['cap evicted'], 300, 'some', [act('create'), act('edit'), act('save')]),
  story('cap full', ['save full'], 300, 'all', [act('create'), act('edit'), act('save')]),
  story('undo at cap', ['undo evicted'], 300, 'some', [act('remove'), act('create'), act('edit'), act('save'), act('restore')]),
  story('undo keeps newer', ['undo full'], 300, 'all', [act('remove'), act('create'), act('edit'), act('save'), act('restore')]),
  story('undo full retried', ['undo full', 'undo retried'], 300, 'all', [act('remove'), act('create'), act('edit'), act('save'), act('pin', 0, 0, true), act('restore'), act('pin', 1, 1), act('restore')]),
];

oracleProperty({
  id: 'history-store.undo-window',
  ...shared({
    law: LAWS.undo,
    statement: 'For every delete, its token brings back exactly the deleted chat once before 8000 ms pass; later it answers expired while its tombstone is stored and unknown once it is gone; a used or unknown token answers unknown; a token whose chat is stored again answers exists and is spent. Every storage write drops the tombstones whose window closed.',
    authority: 'src/history-store.js removeConversation, restoreConversation and pruneExpiredTombstones JSDoc (UNDO_WINDOW_MS = 8000); tests/e2e/suites/history-undo-tombstone.mjs: "an expired tombstone is pruned when a pin is the next write".',
    calibration: { name: 'undo inside the window refused', history: { constructed: 'undo window' }, corrupt: corrupt((value) => value.kind === 'restore', (value) => ({ ...value, result: { ok: false, reason: 'expired' } })) },
    constructed,
  }),
  owns: ['src/history-store.js#removeConversation', 'src/history-store.js#restoreConversation', 'src/history-store.js#setPinned', 'src/history-store.js#saveConversation'],
});

oracleProperty({
  id: 'history-store.cap',
  ...shared({
    law: LAWS.cap,
    statement: 'Storage never holds more than 300 chats: a save or an Undo keeps every pinned chat, the chat it writes and the newest other unpinned chats, and refuses full, keeping the token, when the pinned ones leave no room or when an Undo would drop a chat newer than the one it restores.',
    authority: 'src/history-store.js capConversations and restoreConversation JSDoc; tests/e2e/suites/history-cap-keeps.mjs: "undo with one slot left keeps the restored chat and drops the older unpinned one"; decision by Hieu Thanh (GitHub hieuthahn), 2026-12-04: an Undo refuses full rather than drop a newer chat.',
    calibration: { name: 'full save reported as saved', history: { constructed: 'cap full' }, corrupt: corrupt(resultIs('save', 'full'), okInstead) },
    constructed,
  }),
  owns: ['src/history-store.js#saveConversation', 'src/history-store.js#restoreConversation'],
});
