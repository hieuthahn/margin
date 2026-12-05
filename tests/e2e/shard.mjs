/**
 * Keep the suites of shard `index/total`, dealing the sorted list round-robin so every suite runs in exactly one shard.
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

  return files.filter((_, position) => position % total === index - 1);
}
