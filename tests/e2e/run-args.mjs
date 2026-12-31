export const usage = `Usage: node tests/e2e/run.mjs [suite ...] [options]

Without a suite name, every suite runs.

  --jobs N      run N suites at a time (default 4, or MARGIN_E2E_JOBS)
  --skip NAME   leave a suite out, repeatable
  --shard I/N   run one of N equal parts
  --no-build    reuse dist instead of building it
  --retry       run a suite that failed under load once more, alone
  --help        show this text`;

/**
 * Read the runner's command line, and throw on an option it does not know, so a typo never starts every suite.
 *
 * @param {string[]} args - Arguments after the script name.
 * @param {string | undefined} [defaultJobs] - Worker count when `--jobs` is absent.
 * @returns {{ jobs: number, names: string[], skips: string[], shard: string | undefined, build: boolean, retry: boolean, help: boolean }}
 */
export function parseArgs (args, defaultJobs = '4') {
  const names = [];
  const skips = [];
  let shard;
  let requested = defaultJobs;
  let build = true;
  let retry = false;
  let help = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--jobs') {
      requested = args[i + 1]?.startsWith('--') ? '' : args[i + 1] ?? '';
      i += 1;
    } else if (args[i].startsWith('--jobs=')) {
      requested = args[i].slice('--jobs='.length);
    } else if (args[i] === '--shard') {
      shard = args[i + 1] ?? '';
      i += 1;
    } else if (args[i].startsWith('--shard=')) {
      shard = args[i].slice('--shard='.length);
    } else if (args[i] === '--skip') {
      skips.push(args[i + 1] ?? '');
      i += 1;
    } else if (args[i] === '--no-build') {
      build = false;
    } else if (args[i] === '--retry') {
      retry = true;
    } else if (args[i] === '--help' || args[i] === '-h') {
      help = true;
    } else if (args[i].startsWith('-')) {
      throw new Error(`unknown option ${args[i]}\n\n${usage}`);
    } else {
      names.push(args[i]);
    }
  }
  if (!help && !/^[1-9]\d*$/.test(requested)) {
    throw new Error(`--jobs needs a positive whole number, got "${requested}"`);
  }

  return { jobs: Number(requested), names, skips, shard, build, retry, help };
}
