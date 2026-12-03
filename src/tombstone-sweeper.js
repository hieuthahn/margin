import { pruneExpiredTombstones, TOMBSTONE_KEY, untilTombstoneExpiry } from './history-store.js';

let timer = 0;

/**
 * Prune again once the given time has passed, replacing any earlier schedule.
 * @param {number | null} wait milliseconds until the oldest live tombstone expires, or null when none is live
 */
function scheduleSweep (wait) {
  clearTimeout(timer);
  if (wait !== null) {
    timer = setTimeout(sweep, wait + 50);
  }
}

/**
 * Prune expired delete tombstones now and schedule the next prune.
 * @returns {Promise<void>}
 */
async function sweep () {
  scheduleSweep(await pruneExpiredTombstones().catch((error) => {
    console.error('tombstone prune failed', error);

    return null;
  }));
}

/**
 * Keep deleted chat content from outliving its Undo window when no panel is open.
 * A sweep runs when the worker or the browser starts, and each tombstone write schedules one for its expiry.
 */
export function watchTombstones () {
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === 'local' && changes[TOMBSTONE_KEY]) {
      scheduleSweep(await untilTombstoneExpiry());
    }
  });
  chrome.runtime.onStartup.addListener(sweep);
  sweep();
}
