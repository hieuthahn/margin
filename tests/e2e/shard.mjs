const usualSeconds = 4;
const slowSeconds = {
  'claim-contend': 14,
  'claim-save-tombstone-race': 13,
  'claim-save-unclaimed': 13,
  googledocs: 16,
  'history-delete-sync': 14,
  'history-merge-retry': 12,
  'history-tombstone-late-read': 13,
  'history-undo-pending': 19,
  'history-undo-tombstone': 40,
  modeswitch: 12,
  onboard: 43,
  pushmode: 47,
  qaround: 17,
  security: 21,
  selectionspoof: 18,
  settingsnav: 16,
  'sidebar-click': 20,
  'sidepanel-long-loading': 46,
  'sidepanel-per-tab': 52,
  'single-writer': 13,
  'tombstone-sweep-retry': 12,
  virtuallists: 16,
};

/**
 * Estimate how long a suite runs on CI, so an unlisted or new suite counts as a usual one.
 *
 * @param {string} file - Suite file name.
 * @returns {number}
 */
const estimateSeconds = (file) => slowSeconds[file.replace(/\.mjs$/, '')] ?? usualSeconds;

/**
 * Keep the suites of shard `index/total`, dealing the slowest first to the lightest shard so every suite runs in exactly one shard.
 *
 * @param {string[]} files - Sorted suite file names.
 * @param {string | undefined} spec - `index/total` with 1 <= index <= total, or undefined for every suite.
 * @returns {string[]}
 */
export function pickShard (files, spec) {
  if (spec === undefined) {
    return files;
  }
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(spec);
  if (!match || Number(match[1]) > Number(match[2])) {
    throw new Error(`--shard needs index/total with 1 <= index <= total, got "${spec}"`);
  }
  const [index, total] = [Number(match[1]), Number(match[2])];
  const shards = Array.from({ length: total }, () => ({ seconds: 0, files: [] }));
  for (const file of files.toSorted((a, b) => estimateSeconds(b) - estimateSeconds(a))) {
    const lightest = shards.reduce((least, shard) => (shard.seconds < least.seconds ? shard : least));
    lightest.seconds += estimateSeconds(file);
    lightest.files.push(file);
  }

  return shards[index - 1].files.sort();
}
