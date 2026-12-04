/**
 * The history store oracles' shared harness: an in-memory chrome.storage, the driver that runs a history on the real
 * store, the declared states, and the options every property shares.
 */
import { vi } from 'vitest';
import fc from 'fast-check';
import { differs, pass } from '@tanstack/oracles';
import { KINDS, T0, firstBreak, line, model, resolve, startOf } from './history-store-model.mjs';

const area = {};
const patches = [];
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
globalThis.BroadcastChannel = undefined;
globalThis.chrome = { storage: { local: {
  get: async (key) => (key in area ? { [key]: structuredClone(area[key]) } : {}),
  set: async (patch) => {
    patches.push(structuredClone(patch));
    Object.entries(patch).forEach(([key, value]) => { area[key] = structuredClone(value); });
  },
} } };
const store = await import('../../src/history-store.js');

const action = fc.record({ kind: fc.constantFrom(...KINDS), a: fc.nat({ max: 9 }), b: fc.nat({ max: 3 }), flag: fc.boolean() });
export const arbitrary = fc.record({
  seedTotal: fc.constantFrom(0, 1, 3, 298, 299, 300),
  pinnedShare: fc.constantFrom('none', 'some', 'allButOne', 'all'),
  actions: fc.array(action, { maxLength: 12 }),
});
export const act = (kind, a = 0, b = 0, flag = false) => ({ kind, a, b, flag });
export const story = (name, enters, seedTotal, pinnedShare, actions) => ({ name, enters, build: () => ({ seedTotal, pinnedShare, actions }) });

/**
 * Name every state a history enters, from the model's answers alone.
 * @param {object} plan
 * @param {Array<object>} owed
 * @returns {Set<string>}
 */
function statesOf (plan, owed) {
  const found = new Set();
  const fullAt = new Set();
  owed.forEach(({ kind, result, list, tombs }, index) => {
    const step = plan.steps[index];
    const text = JSON.stringify(result);
    const add = (state, when) => when && found.add(state);
    const before = index === 0 ? startOf(plan) : owed[index - 1].list;
    const gone = before.some((entry) => !list.some((kept) => kept.startsWith(`${entry.split('|')[0]}|`)));
    const bumped = plan.steps.slice(0, index).some((earlier) => earlier.kind === 'bump');
    add('stale refused', text.includes('"stale"') && !bumped);
    add('foreign stale', kind === 'save' && text.includes('"stale"') && bumped);
    add('deleted refused', text.includes('"deleted"'));
    add('burst', kind === 'burst' && result !== 'absent');
    add('created saved', kind === 'save' && result?.ok === true && step && plan.steps.slice(0, index).some((earlier) => earlier.kind === 'create'));
    add('save full', (kind === 'save' || kind === 'burst') && text.includes('"full"'));
    add('cap evicted', kind === 'save' && result?.ok === true && gone);
    add('undo restored', kind === 'restore' && result?.ok === true);
    add('undo evicted', kind === 'restore' && result?.ok === true && gone);
    add('undo retried', kind === 'restore' && result?.ok === true && fullAt.has(step.removal));
    add('undo full', kind === 'restore' && text.includes('"full"'));
    add('undo expired', kind === 'restore' && text.includes('"expired"'));
    add('undo unknown', kind === 'restore' && text.includes('"unknown"'));
    add('undo exists', kind === 'restore' && text.includes('"exists"'));
    add('tombstone pruned', ['save', 'burst', 'pin', 'remove'].includes(kind) && index > 0 && owed[index - 1].tombs.some((entry) => !tombs.includes(entry) && !entry.startsWith(`${step.target}@`)));
    add('pinned', kind === 'pin' && result === true);
    add('pin missing', kind === 'pin' && result === false);
    if (kind === 'restore' && text.includes('"full"')) {
      fullAt.add(step.removal);
    }
  });

  return found;
}

/**
 * Seed storage, then run each step on the real store with a virtual clock and record its result, the chat lists it
 * wrote, and the chats and tombstones stored after it.
 * @param {{ seeds: Array<object>, steps: Array<object> }} plan
 * @param {(checkpoint: string, value: unknown) => void} observe
 */
async function driver ({ seeds, steps }, observe) {
  Object.keys(area).forEach((key) => delete area[key]);
  area.conversations = seeds.map(({ id, pinned, rev, updatedAt, texts }) => ({
    id, title: 't', url: 'https://a.test/', preset: 'p', sessions: {}, createdAt: updatedAt, updatedAt, rev,
    messages: texts.map((text) => ({ role: 'user', text })), ...(pinned ? { pinned } : {}),
  }));
  let now = T0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const created = [];
  const copies = [];
  const tokens = [];
  const removed = [];
  const labelOf = (id) => {
    const index = created.findIndex((conversation) => conversation.id === id);

    return index >= 0 ? `c${index}` : id;
  };
  const idOf = (label) => (label.startsWith('c') ? created[Number(label.slice(1))].id : label);
  const lineOf = (stored) => line(labelOf(stored.id), {
    pinned: Boolean(stored.pinned), rev: stored.rev ?? 0, updatedAt: stored.updatedAt, texts: stored.messages.map((message) => message.text),
    meta: `${stored.title}|${stored.url}|${stored.preset}|${stored.createdAt - T0}|${JSON.stringify(stored.sessions)}`,
  });
  const edit = (copy, text) => {
    copy.messages.push({ role: 'user', text });
    copy.updatedAt = now;
  };
  const run = async (step, index) => {
    const copy = copies[step.copy];
    switch (step.kind) {
      case 'create':
        created.push(store.createConversation({ title: 't', url: 'https://a.test/', preset: 'p' }));
        copies.push(created.at(-1));

        return null;
      case 'edit':
        return copy ? (edit(copy, `e${index}`), null) : 'absent';
      case 'save':
        return copy ? store.saveConversation(copy) : 'absent';
      case 'burst': {
        if (!copy) {
          return 'absent';
        }
        edit(copy, `e${index}a`);
        const first = store.saveConversation(copy);
        edit(copy, `e${index}b`);

        return Promise.all([first, store.saveConversation(copy)]);
      }
      case 'load': {
        const found = (await store.listConversations()).find((conversation) => conversation.id === idOf(step.target));
        copies.push(found ?? null);

        return Boolean(found);
      }
      case 'pin':
        return store.setPinned(idOf(step.target), step.pinned);
      case 'remove': {
        const record = area.conversations?.find((conversation) => conversation.id === idOf(step.target));
        tokens.push(await store.removeConversation(idOf(step.target)));
        removed.push(tokens.at(-1) ? structuredClone(record) : null);

        return tokens.at(-1) ? 'token' : null;
      }
      case 'restore':
        return store.restoreConversation(tokens[step.removal] ?? 'no-token');
      case 'bump': {
        const target = area.conversations?.find((conversation) => conversation.id === idOf(step.target));
        if (target) {
          target.rev = (target.rev ?? 0) + 1;
        }

        return Boolean(target);
      }
      case 'revive': {
        const record = removed[step.removal];
        if (!record || area.conversations.some((conversation) => conversation.id === record.id)) {
          return false;
        }
        area.conversations.push(structuredClone(record));

        return true;
      }
      default:
        now += step.ms;

        return null;
    }
  };
  try {
    for (const [index, step] of steps.entries()) {
      now += 1;
      patches.length = 0;
      let result;
      try {
        result = await run(step, index);
      } catch (error) {
        result = { error: String(error?.message ?? error) };
      }
      const writes = patches.filter((patch) => 'conversations' in patch).map((patch) => (Array.isArray(patch.conversations) ? patch.conversations.map(lineOf).toSorted() : [`not a list: ${patch.conversations}`]));
      const list = await store.listConversations().then((all) => all.map(lineOf)).catch((error) => [`error: ${error?.message ?? error}`]);
      const recorded = 'conversationTombstones' in area ? area.conversationTombstones : [];
      const tombs = !Array.isArray(recorded) ? [`not a list: ${recorded}`] : recorded.map((tomb) => `${labelOf(tomb.id)}@${tomb.deletedAt - T0}`).toSorted();
      observe('step', { kind: step.kind, result, list, tombs, writes });
    }
  } finally {
    clock.mockRestore();
  }
}

/**
 * Build the check of one law: the first step that differs from the model fails it only when that step breaks this law.
 * @param {string} law
 * @returns {(plan: object, observations: Array<object>, owed: Array<object>) => object}
 */
const checkFor = (law) => (plan, observations, owed) => {
  const seen = observations.filter((observation) => observation.checkpoint === 'step').map((observation) => observation.value);
  const broken = firstBreak(owed, seen, startOf(plan));

  return broken?.law === law ? differs(`step ${broken.index}`, law, seen[broken.index], owed[broken.index]) : pass;
};

/**
 * Corrupt the first step a predicate picks, for a calibration.
 * @param {(value: object) => boolean} pick
 * @param {(value: object) => object} change
 * @returns {(trace: Array<object>) => Array<object> | undefined}
 */
export const corrupt = (pick, change) => (trace) => {
  const index = trace.findIndex((observation) => observation.checkpoint === 'step' && pick(observation.value));

  return index < 0 ? undefined : trace.with(index, { ...trace[index], value: change(trace[index].value) });
};
export const okInstead = (value) => ({ ...value, result: { ok: true } });
export const resultIs = (kind, reason) => (value) => value.kind === kind && value.result?.reason === reason;

/**
 * Build the options every law shares, around one law's statement, authority, calibration and constructed histories.
 * @param {{ law: string, statement: string, authority: string, calibration: object, constructed: Array<object> }} options
 * @returns {object}
 */
export const shared = ({ law, statement, authority, calibration, constructed }) => {
  const states = [...new Set(constructed.flatMap((history) => history.enters))];

  return {
    law: { statement, authority, limits: 'One panel: the cross-panel claim and Web Locks are off. Seeds hold 0, 1, 3 or 298 to 300 chats; targets reach the ten newest seeds and every created chat. Another panel appears only as a direct storage write that raises a rev or brings a deleted chat back.' },
    histories: { arbitrary, runs: 25, bases: 1, fixedSeeds: [20261204], constructed, states },
    resolve,
    model: (plan) => model(plan),
    reached: (plan, trace, owed) => new Set([...statesOf(plan, owed)].filter((state) => states.includes(state))),
    driver,
    check: checkFor(law),
    calibrations: [{ ...calibration, law }],
  };
};
