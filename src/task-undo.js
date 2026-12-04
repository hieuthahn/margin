import { countChange, undoInPendingSaves } from './history-store.js';

const unsavedTicks = new WeakMap();

/**
 * Track one tick of a task box so that an earlier failed save cannot undo a later tick of the same box.
 * An undo that a later tick overtakes hands that tick the state to fall back to.
 * @param {object} record the message record that holds the task list
 * @param {number} index
 * @param {boolean} before whether the box was ticked before this change
 * @returns {{ settle: () => void, undo: (putBack: (target: object, ticked: boolean) => void) => boolean | null }} undo puts the box back on the record and in pending saves, and gives the state it restored, or null when a later tick owns the box
 */
export function trackTick (record, index, before) {
  const boxes = unsavedTicks.get(record) ?? new Map();
  unsavedTicks.set(record, boxes);
  const queue = boxes.get(index) ?? [];
  boxes.set(index, queue);
  const change = { before, madeAt: countChange() };
  queue.push(change);
  const settle = () => {
    queue.splice(queue.indexOf(change), 1);
  };
  const undo = (putBack) => {
    const position = queue.indexOf(change);
    settle();
    const next = queue[position];
    undoInPendingSaves(change.madeAt, ({ twinOf }) => {
      const twin = twinOf(record);
      if (twin) {
        putBack(twin, change.before);
      }
    }, next?.madeAt);
    if (next) {
      next.before = change.before;

      return null;
    }
    putBack(record, change.before);

    return change.before;
  };

  return { settle, undo };
}
