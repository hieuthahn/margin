const unsavedTicks = new WeakMap();

/**
 * Track one tick of a task box so that an earlier failed save cannot undo a later tick of the same box.
 * An undo that a later tick overtakes hands that tick the state to fall back to.
 * @param {object} record the message record that holds the task list
 * @param {number} index
 * @param {boolean} before whether the box was ticked before this change
 * @returns {{ settle: () => void, undo: () => boolean | null }} undo gives the state to restore, or null when a later tick owns the box
 */
export function trackTick (record, index, before) {
  const boxes = unsavedTicks.get(record) ?? new Map();
  unsavedTicks.set(record, boxes);
  const queue = boxes.get(index) ?? [];
  boxes.set(index, queue);
  const change = { before };
  queue.push(change);
  const settle = () => {
    queue.splice(queue.indexOf(change), 1);
  };
  const undo = () => {
    const position = queue.indexOf(change);
    settle();
    const next = queue[position];
    if (next) {
      next.before = change.before;

      return null;
    }

    return change.before;
  };

  return { settle, undo };
}
