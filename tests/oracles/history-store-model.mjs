/**
 * The history store's oracle model: a plain map of stored chats, the delete tombstones and the panels' copies.
 * It imports nothing from production, so it cannot share a mistake with it.
 */
export const CAP = 300;
export const UNDO_MS = 8000;
export const T0 = 1_800_000_000_000;
export const TICKS = [1, 7997, 7998, 3000];
export const KINDS = ['create', 'edit', 'save', 'burst', 'load', 'pin', 'remove', 'restore', 'tick', 'bump', 'revive'];
export const LAWS = {
  versions: 'save versions',
  deleted: 'deleted stays deleted',
  undo: 'undo window',
  pin: 'pin keeps version',
  cap: 'storage cap',
  reads: 'reads and no throw',
};

/**
 * Tell whether seed number i starts pinned for a share of pinned seeds.
 * @param {string} share
 * @param {number} index
 * @param {number} total
 * @returns {boolean}
 */
function seedPinned (share, index, total) {
  return share === 'all' || (share === 'some' && index % 3 === 0) || (share === 'allButOne' && index !== total - 1);
}

/**
 * Write the fields a chat keeps from its creation, as the driver reads them back.
 * @param {number} createdAt
 * @returns {string}
 */
export function metaOf (createdAt) {
  return `t|https://a.test/|p|${createdAt - T0}|{}`;
}

/**
 * Turn a generated history into concrete steps, dropping actions that need a copy or a chat the history never made.
 * @param {{ seedTotal: number, pinnedShare: string, actions: Array<{ kind: string, a: number, b: number, flag: boolean }> }} history
 * @returns {{ seeds: Array<object>, steps: Array<object> }}
 */
export function resolve ({ seedTotal, pinnedShare, actions }) {
  const seeds = Array.from({ length: seedTotal }, (_, index) => {
    const updatedAt = T0 - 10_000 - index;

    return { id: `s${index}`, pinned: seedPinned(pinnedShare, index, seedTotal), rev: 1, updatedAt, texts: [`s${index}`], meta: metaOf(updatedAt) };
  });
  let creates = 0;
  let copies = 0;
  let removals = 0;
  const target = ({ a, flag }) => {
    if (flag && creates > 0) {
      return `c${a % creates}`;
    }
    if (seedTotal > 0) {
      return `s${a % seedTotal}`;
    }

    return creates > 0 ? `c${a % creates}` : null;
  };
  const steps = [];
  for (const action of actions) {
    const { kind, a, b } = action;
    if (kind === 'create') {
      steps.push({ kind, label: `c${creates}` });
      creates += 1;
      copies += 1;
    } else if (kind === 'edit' || kind === 'save' || kind === 'burst') {
      if (copies > 0) {
        steps.push({ kind, copy: a % copies });
      }
    } else if (kind === 'restore' || kind === 'revive') {
      steps.push({ kind, removal: removals > 0 ? a % removals : -1 });
    } else if (kind === 'tick') {
      steps.push({ kind, ms: TICKS[b % TICKS.length] });
    } else {
      const chat = target(action);
      if (chat === null) {
        continue;
      }
      steps.push(kind === 'pin' ? { kind, target: chat, pinned: b % 2 === 0 } : { kind, target: chat });
      copies += kind === 'load' ? 1 : 0;
      removals += kind === 'remove' ? 1 : 0;
    }
  }

  return { seeds, steps };
}

/**
 * Write one stored chat as the line the driver and the model compare.
 * @param {string} label
 * @param {{ pinned: boolean, rev: number, updatedAt: number, texts: Array<string>, meta: string }} record
 * @returns {string}
 */
export function line (label, { pinned, rev, updatedAt, texts, meta }) {
  return `${label}|${pinned ? 1 : 0}|${rev}|${updatedAt - T0}|${texts.join('/')}|${meta}`;
}

const newestFirst = ([, left], [, right]) => right.updatedAt - left.updatedAt;

/**
 * List the stored chats newest first, as listConversations promises.
 * @param {Map<string, object>} stored
 * @returns {Array<string>}
 */
function listOf (stored) {
  return [...stored].sort(newestFirst).map(([id, record]) => line(id, record));
}

/**
 * List the seeded chats newest first, as storage holds them before the first step.
 * @param {{ seeds: Array<object> }} plan
 * @returns {Array<string>}
 */
export function startOf ({ seeds }) {
  return listOf(new Map(seeds.map(({ id, ...record }) => [id, record])));
}

/**
 * Store a record under the cap. The chat it writes and every pinned chat must stay; the newest unpinned others fill
 * the slots left. A new or unpinned record that does not fit beside the pinned chats is refused, changing nothing.
 * @param {Map<string, object>} stored
 * @param {string} id
 * @param {object} record
 * @param {boolean} adding
 * @returns {boolean} whether the record was stored
 */
function fit (stored, id, record, adding) {
  const others = [...stored].filter(([other]) => other !== id).sort(newestFirst);
  const kept = new Set([id, ...others.filter(([, other]) => other.pinned).map(([other]) => other)]);
  if (kept.size > CAP && (!record.pinned || adding)) {
    return false;
  }
  others.filter(([, other]) => !other.pinned).slice(0, Math.max(CAP - kept.size, 0)).forEach(([other]) => kept.add(other));
  [...stored.keys()].filter((other) => !kept.has(other)).forEach((other) => stored.delete(other));
  stored.set(id, record);

  return true;
}

/**
 * Drop every stored tombstone whose Undo window has closed, as each write does.
 * @param {{ tombs: Array<object | null>, now: number }} world
 */
function prune ({ tombs, now }) {
  tombs.filter((tomb) => tomb?.stored && now - tomb.deletedAt >= UNDO_MS).forEach((tomb) => { tomb.stored = false; });
}

/**
 * Record a write of the chat list, pruning expired tombstones with it.
 * @param {object} world
 */
function write (world) {
  prune(world);
  world.writes.push(listOf(world.stored).toSorted());
}

/**
 * Save a copy: refuse a deleted or stale one, else store its messages one revision up and cut storage to the cap.
 * @param {object} world
 * @param {object | null} copy
 * @returns {object | string}
 */
function save (world, copy) {
  if (!copy) {
    return 'absent';
  }
  const existing = world.stored.get(copy.id);
  if (!existing && !copy.isNew) {
    return { ok: false, reason: 'deleted' };
  }
  if (existing && copy.base !== existing.rev) {
    return { ok: false, reason: 'stale' };
  }
  const record = { pinned: existing?.pinned ?? false, rev: (existing?.rev ?? 0) + 1, updatedAt: copy.updatedAt, texts: [...copy.texts], meta: copy.meta };
  if (!fit(world.stored, copy.id, record, !existing)) {
    return { ok: false, reason: 'full' };
  }
  Object.assign(copy, { base: record.rev, isNew: false });
  write(world);

  return { ok: true };
}

/**
 * Undo a delete: put the chat back unchanged inside the window, under the same cap as a new save, but never by
 * dropping a chat newer than the one it brings back.
 * @param {object} world
 * @param {number} removal
 * @returns {object}
 */
function restore (world, removal) {
  const tomb = removal >= 0 ? world.tombs[removal] : null;
  if (!tomb?.stored || world.now - tomb.deletedAt >= UNDO_MS) {
    const reason = tomb?.stored ? 'expired' : 'unknown';
    prune(world);

    return { ok: false, reason };
  }
  if (world.stored.has(tomb.id)) {
    prune(world);
    tomb.stored = false;

    return { ok: false, reason: 'exists' };
  }
  const after = new Map(world.stored);
  const placed = fit(after, tomb.id, structuredClone(tomb.record), true);
  const dropsNewer = [...world.stored].some(([id, record]) => !after.has(id) && record.updatedAt > tomb.record.updatedAt);
  if (!placed || dropsNewer) {
    return { ok: false, reason: 'full' };
  }
  world.stored = after;
  tomb.stored = false;
  write(world);

  return { ok: true };
}

/**
 * Delete a stored chat with a tombstone that replaces any older one for the same chat.
 * @param {object} world
 * @param {string} id
 * @returns {string | null}
 */
function remove (world, id) {
  const record = world.stored.get(id);
  if (!record) {
    world.tombs.push(null);

    return null;
  }
  world.stored.delete(id);
  world.tombs.filter((tomb) => tomb?.id === id).forEach((tomb) => { tomb.stored = false; });
  world.tombs.push({ id, record: structuredClone(record), deletedAt: world.now, stored: true });
  write(world);

  return 'token';
}

/**
 * Run one step against the world and return what the caller is owed.
 * @param {object} world
 * @param {object} step
 * @param {number} index
 * @returns {unknown}
 */
function apply (world, step, index) {
  const { stored, copies, tombs, now } = world;
  const edit = (copy, text) => {
    copy.texts.push(text);
    copy.updatedAt = now;
  };
  switch (step.kind) {
    case 'create':
      copies.push({ id: step.label, isNew: true, base: undefined, texts: [], updatedAt: now, meta: metaOf(now) });

      return null;
    case 'edit':
      if (copies[step.copy]) {
        edit(copies[step.copy], `e${index}`);
      }

      return copies[step.copy] ? null : 'absent';
    case 'save':
      return save(world, copies[step.copy]);
    case 'burst': {
      const copy = copies[step.copy];
      if (!copy) {
        return 'absent';
      }
      edit(copy, `e${index}a`);
      const first = save(world, copy);
      edit(copy, `e${index}b`);

      return [first, save(world, copy)];
    }
    case 'load': {
      const record = stored.get(step.target);
      copies.push(record ? { id: step.target, isNew: false, base: record.rev, texts: [...record.texts], updatedAt: record.updatedAt, meta: record.meta } : null);

      return Boolean(record);
    }
    case 'pin':
      if (!stored.has(step.target)) {
        return false;
      }
      stored.get(step.target).pinned = step.pinned;
      write(world);

      return true;
    case 'remove':
      return remove(world, step.target);
    case 'restore':
      return restore(world, step.removal);
    case 'bump':
      if (!stored.has(step.target)) {
        return false;
      }
      stored.get(step.target).rev += 1;

      return true;
    case 'revive': {
      const tomb = step.removal >= 0 ? tombs[step.removal] : null;
      if (!tomb || stored.has(tomb.id)) {
        return false;
      }
      stored.set(tomb.id, structuredClone(tomb.record));

      return true;
    }
    default:
      world.now += step.ms;

      return null;
  }
}

/**
 * Predict every step's result, the writes of the chat list it makes, and the chats and tombstones stored after it.
 * @param {{ seeds: Array<object>, steps: Array<object> }} plan
 * @returns {Array<{ kind: string, result: unknown, list: Array<string>, tombs: Array<string>, writes: Array<Array<string>> }>}
 */
export function model ({ seeds, steps }) {
  const world = { stored: new Map(seeds.map(({ id, ...record }) => [id, structuredClone(record)])), copies: [], tombs: [], now: T0, writes: [] };

  return steps.map((step, index) => {
    world.now += 1;
    world.writes = [];
    const result = apply(world, step, index);
    const tombs = world.tombs.filter((tomb) => tomb?.stored).map((tomb) => `${tomb.id}@${tomb.deletedAt - T0}`).toSorted();

    return { kind: step.kind, result, list: listOf(world.stored), tombs, writes: world.writes };
  });
}

/**
 * Tell whether an observed result is the owed one, or a member of an owed set.
 * @param {unknown} owed
 * @param {unknown} seen
 * @returns {boolean}
 */
export function sameResult (owed, seen) {
  return JSON.stringify(owed) === JSON.stringify(seen);
}

/**
 * Name the law a differing step breaks.
 * @param {object} owed
 * @param {object} seen
 * @param {Array<string>} before the owed list before the step
 * @returns {string}
 */
export function lawOf (owed, seen, before) {
  if (seen.result?.error !== undefined || owed.kind !== seen.kind) {
    return LAWS.reads;
  }
  const same = (key) => JSON.stringify(owed[key]) === JSON.stringify(seen[key]);
  const sameSet = JSON.stringify(owed.list.toSorted()) === JSON.stringify(seen.list?.toSorted());
  if (sameResult(owed.result, seen.result) && sameSet && same('writes')) {
    return same('tombs') ? LAWS.reads : LAWS.undo;
  }
  const reasons = JSON.stringify([owed.result, seen.result]);
  if (reasons.includes('"full"')) {
    return LAWS.cap;
  }
  const kept = new Set(owed.list.map((entry) => entry.split('|')[0]));
  const evicted = before.some((entry) => !kept.has(entry.split('|')[0]));
  if (owed.kind === 'save' || owed.kind === 'burst') {
    return reasons.includes('"deleted"') ? LAWS.deleted : evicted ? LAWS.cap : LAWS.versions;
  }
  if (owed.kind === 'restore') {
    return evicted ? LAWS.cap : LAWS.undo;
  }

  return { pin: LAWS.pin, remove: LAWS.undo }[owed.kind] ?? LAWS.reads;
}

/**
 * Find the first step where production left the model, and the law it breaks.
 * @param {Array<object>} owed
 * @param {Array<object>} seen
 * @param {Array<string>} start the seeded list
 * @returns {{ index: number, law: string } | null}
 */
export function firstBreak (owed, seen, start) {
  for (let index = 0; index < Math.max(owed.length, seen.length); index += 1) {
    const [want, got] = [owed[index], seen[index]];
    if (!want || !got) {
      return { index, law: LAWS.reads };
    }
    const differ = ['list', 'tombs', 'writes'].some((key) => JSON.stringify(want[key]) !== JSON.stringify(got[key]));
    if (!sameResult(want.result, got.result) || differ) {
      return { index, law: lawOf(want, got, index === 0 ? start : owed[index - 1].list) };
    }
  }

  return null;
}
