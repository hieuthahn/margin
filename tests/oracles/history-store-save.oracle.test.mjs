/*
This oracle owns the history store's promise that a save never overwrites a newer stored chat and never brings a
deleted chat back. It owns `saveConversation`, and the new chat `createConversation` makes, in `src/history-store.js`, checked on every call's result, on every
chat list the call writes, and on `listConversations()` after it.

```js
saveConversation(copyLoadedBeforeAnotherSave) // → { ok: false, reason: 'stale' }, storage unchanged
saveConversation(copyLoadedBeforeAnotherPanelWrote) // → { ok: false, reason: 'stale' }
saveConversation(copyOfDeletedChat)          // → { ok: false, reason: 'deleted' }
saveConversation(copy); edit(copy); saveConversation(copy) // first write holds only the first edit
```

Which copy may save? Only one whose version storage still holds. A version is the chat's `rev`, its
`updatedAt` and its message count; another panel's save raises `rev` even when the other two stay the same.

The laws, from the JSDoc of `src/history-store.js`:
- save versions: for every copy, a save succeeds only while storage holds the copy's version; it then writes the
  copy's fields and messages one `rev` up and keeps the stored pin, and otherwise returns `stale` and writes nothing. Two saves
  requested back to back each write the copy as it stood when that save was requested.
- deleted stays deleted: for every copy of a saved chat that storage no longer holds, a save returns `deleted` and
  writes nothing.

The model in `history-store-model.mjs` replays each history on a map of chats, the tombstones and the copies, with
the same virtual clock the driver gives `Date.now`. The driver in `history-store-harness.mjs` records every result,
each chat list written to storage, and the stored chats and tombstones after each step.

Limits: one panel only. The cross-panel claim (`conversation-claim.js`) and Web Locks are off, because Node holds a
Web Lock open; another panel appears only as a direct storage write. The `unclaimed` answer and the pending-save
rollback helpers belong to other contracts.
*/
import { oracleProperty } from '@tanstack/oracles';
import { LAWS } from './history-store-model.mjs';
import { act, corrupt, okInstead, resultIs, shared, story } from './history-store-harness.mjs';

const constructed = [
  story('stale', ['stale refused'], 0, 'none', [act('create'), act('save'), act('load', 0, 0, true), act('edit'), act('save'), act('edit', 1), act('save', 1)]),
  story('stale after save', ['stale refused'], 0, 'none', [act('create'), act('save'), act('load', 0, 0, true), act('edit', 1), act('save', 1), act('edit'), act('save')]),
  story('foreign stale', ['foreign stale'], 3, 'none', [act('load'), act('bump'), act('edit'), act('save')]),
  story('deleted', ['deleted refused'], 0, 'none', [act('create'), act('edit'), act('save'), act('remove', 0, 0, true), act('edit'), act('save')]),
  story('burst', ['burst', 'created saved'], 0, 'none', [act('create'), act('edit'), act('save'), act('burst')]),
];

oracleProperty({
  id: 'history-store.save-versions',
  ...shared({
    law: LAWS.versions,
    statement: 'For every copy, a save succeeds only while storage holds the copy\'s version; it then writes the copy\'s fields and messages one rev up and keeps the stored pin, otherwise it returns stale and writes nothing. Back-to-back saves each write the copy as it stood when requested.',
    authority: 'src/history-store.js saveConversation JSDoc: "rejecting a save when ... the conversation was ... changed in storage since this copy was loaded"; writeConversation JSDoc: an overtaken save "writes its request-time snapshot".',
    calibration: { name: 'stale reported as saved', history: { constructed: 'stale' }, corrupt: corrupt(resultIs('save', 'stale'), okInstead) },
    constructed,
  }),
  owns: ['src/history-store.js#saveConversation', 'src/history-store.js#createConversation'],
});

oracleProperty({
  id: 'history-store.deleted',
  ...shared({
    law: LAWS.deleted,
    statement: 'For every copy of a saved chat that storage no longer holds, a save returns deleted and writes nothing.',
    authority: 'src/history-store.js saveConversation JSDoc: "rejecting a save when ... the conversation was deleted".',
    calibration: { name: 'deleted reported as saved', history: { constructed: 'deleted' }, corrupt: corrupt(resultIs('save', 'deleted'), okInstead) },
    constructed,
  }),
  owns: ['src/history-store.js#saveConversation', 'src/history-store.js#createConversation'],
});
