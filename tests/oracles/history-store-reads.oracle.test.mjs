/*
This oracle owns the history store's promise that pinning changes nothing but the pin and that reads list every
stored chat as it was written. It owns `setPinned`, `listConversations` and `createConversation` in
`src/history-store.js`, and the no-throw promise of every call the other history oracles own, checked on every call's result and on the stored chats after it.

```js
setPinned(id, true)                          // → true, rev unchanged, the open copy still saves
setPinned(deletedId, true)                   // → false, storage unchanged
listConversations()                          // → every stored chat, newest first, title, url and preset intact
```

The laws, from the JSDoc of `src/history-store.js`:
- pin keeps version: for every stored chat, `setPinned` changes only the pin, never its `rev`, and answers false for
  a chat that is not stored.
- reads and no throw: `listConversations` lists every stored chat newest first with the fields it was created with,
  creating or editing a copy writes nothing, and no call throws.

The model in `history-store-model.mjs` and the driver in `history-store-harness.mjs` are shared with the save oracle.

Limits: one panel only. The cross-panel claim and Web Locks are off; another panel appears only as a direct storage
write. `isDeleted` and `deletedConversation` belong to other contracts.
*/
import { oracleProperty } from '@tanstack/oracles';
import { LAWS } from './history-store-model.mjs';
import { act, corrupt, shared, story } from './history-store-harness.mjs';

const constructed = [
  story('pin', ['pinned'], 3, 'none', [act('load'), act('pin'), act('edit'), act('save')]),
  story('pin missing', ['pin missing'], 3, 'none', [act('remove'), act('pin')]),
  story('created', ['created saved'], 0, 'none', [act('create'), act('edit'), act('save')]),
];

oracleProperty({
  id: 'history-store.pin',
  ...shared({
    law: LAWS.pin,
    statement: 'For every stored chat, setPinned changes only its pin, never its rev, and answers false for a chat that is not stored.',
    authority: 'src/history-store.js setPinned JSDoc: "without touching its revision, so a panel that is writing it keeps its claim"; @returns "whether the conversation still existed".',
    calibration: { name: 'pin reported missing', history: { constructed: 'pin' }, corrupt: corrupt((value) => value.kind === 'pin', (value) => ({ ...value, result: false })) },
    constructed,
  }),
  owns: ['src/history-store.js#setPinned'],
});

oracleProperty({
  id: 'history-store.reads',
  ...shared({
    law: LAWS.reads,
    statement: 'listConversations lists every stored chat newest first with the fields it was created with, creating or editing a copy writes nothing, and no call throws on valid input.',
    authority: 'src/history-store.js listConversations JSDoc: "Read every stored conversation, newest first"; createConversation JSDoc: "Create an empty conversation record".',
    calibration: { name: 'list out of order', history: { constructed: 'pin' }, corrupt: corrupt((value) => value.kind === 'load', (value) => ({ ...value, list: value.list.toReversed() })) },
    constructed,
  }),
  owns: ['src/history-store.js#listConversations', 'src/history-store.js#createConversation', 'src/history-store.js#saveConversation', 'src/history-store.js#removeConversation', 'src/history-store.js#restoreConversation', 'src/history-store.js#setPinned'],
});
