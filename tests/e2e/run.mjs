import { spawn } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { buildExtension, prepareAllSites } from './prepare.mjs';
import { pickShard } from './shard.mjs';

const suitesDir = new URL('./suites/', import.meta.url).pathname;
const outDir = new URL('./out/', import.meta.url).pathname;
const args = process.argv.slice(2);
const timeout = 240_000;
const defaultJobs = 4;
const running = new Set();
let stopping = false;

/**
 * Read the worker count from `--jobs N`, `--jobs=N` or MARGIN_E2E_JOBS, else run four suites at a time, the suites `--skip NAME` leaves out, and `--shard i/n`.
 *
 * @returns {{ jobs: number, names: string[], skips: string[], shard: string | undefined }}
 */
function parseArgs () {
  const names = [];
  const skips = [];
  let shard;
  let requested = process.env.MARGIN_E2E_JOBS;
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
    } else if (!args[i].startsWith('--')) {
      names.push(args[i]);
    }
  }
  if (requested !== undefined && !/^[1-9]\d*$/.test(requested)) {
    console.error(`--jobs needs a positive whole number, got "${requested}"`);
    process.exit(2);
  }
  return { jobs: requested === undefined ? defaultJobs : Number(requested), names, skips, shard };
}

/**
 * Send a signal to a suite's process group, falling back to the suite alone.
 *
 * @param {import('node:child_process').ChildProcess} child - Suite process, leader of its own group.
 * @param {NodeJS.Signals} signal - Signal to send.
 */
function signalGroup (child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

/**
 * Stop a suite with SIGTERM so Playwright closes the Chrome it launched in its own group, then SIGKILL what is left.
 *
 * @param {import('node:child_process').ChildProcess} child - Suite process.
 */
function stopSuite (child) {
  signalGroup(child, 'SIGTERM');
  setTimeout(() => signalGroup(child, 'SIGKILL'), 5000).unref();
}

/**
 * Run one suite and count the PASS and FAIL lines it prints to stdout.
 *
 * @param {string} file - Suite file name.
 * @returns {Promise<{ file: string, pass: number, fail: number, exit: string, output: string }>}
 */
function runSuite (file) {
  return new Promise((resolve) => {
    const settle = (exit, output) => resolve({ file, pass: 0, fail: 0, exit, output });
    if (stopping) {
      settle('stopped', '');
      return;
    }
    let child;
    try {
      child = spawn(process.execPath, [`${suitesDir}${file}`], { cwd: outDir, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    } catch (error) {
      settle('spawn-error', error.message);
      return;
    }
    if (!child.pid) {
      child.once('error', (error) => settle('spawn-error', error.message));
      return;
    }
    running.add(child);
    const stdout = [];
    const stderr = [];
    let timedOut = false;
    let spawnError = '';
    const timer = setTimeout(() => {
      timedOut = true;
      stopSuite(child);
    }, timeout);
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', (error) => {
      spawnError = error.message;
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      running.delete(child);
      const out = Buffer.concat(stdout).toString('utf8');
      const lines = out.split('\n');
      resolve({
        file,
        pass: lines.filter((l) => l.startsWith('PASS')).length,
        fail: lines.filter((l) => l.startsWith('FAIL')).length,
        exit: timedOut ? 'timeout' : spawnError ? 'spawn-error' : String(status),
        output: `${out}\n${Buffer.concat(stderr).toString('utf8')}${spawnError}`,
      });
    });
  });
}

/**
 * Run every file through a pool of `jobs` workers and call `onResult` as each suite finishes.
 *
 * @param {string[]} files - Suite file names.
 * @param {number} jobs - Maximum concurrent suites.
 * @param {(result: Awaited<ReturnType<typeof runSuite>>) => void} onResult - Called per finished suite.
 * @returns {Promise<void>}
 */
async function runPool (files, jobs, onResult) {
  const queue = [...files];
  const worker = async () => {
    for (let file = queue.shift(); file && !stopping; file = queue.shift()) {
      onResult(await runSuite(file));
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, worker));
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopping = true;
    if (running.size === 0) {
      console.log('interrupted before any suite ran');
      process.exit(130);
    }
    for (const child of running) {
      stopSuite(child);
    }
    setTimeout(() => process.exit(130), 5500);
  });
}

const { jobs, names, skips, shard } = parseArgs();
const allFiles = (await readdir(suitesDir)).filter((f) => f.endsWith('.mjs'));
const picked = allFiles.filter((f) => (!names.length || names.includes(f.replace(/\.mjs$/, ''))) && !skips.includes(f.replace(/\.mjs$/, ''))).sort();
const unknown = [...names, ...skips].filter((name) => !allFiles.includes(`${name}.mjs`));
if (unknown.length || !picked.length) {
  console.error(`no suite named: ${unknown.join(', ') || '(none found)'}`);
  process.exit(2);
}
let files;
try {
  files = pickShard(picked, shard);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
if (!files.length) {
  console.log(`shard ${shard} has no suites`);
  process.exit(0);
}
if (!args.includes('--no-build')) {
  buildExtension();
}
await prepareAllSites();
await mkdir(outDir, { recursive: true });

const failed = [];
const flaky = [];
const isFailure = (r) => r.fail || r.exit !== '0' || !r.pass;
const excerpt = (r) => {
  const lines = r.output.split('\n');
  const tail = lines.filter((l) => !l.startsWith('PASS') && !l.startsWith('FAIL')).slice(-20);
  console.log(`--- ${r.file} ---\n${[...lines.filter((l) => l.startsWith('FAIL')), ...tail].join('\n')}`);
};
const report = (r) => console.log(`${r.file} pass=${r.pass} fail=${r.fail} exit=${r.exit}`);
const workers = Math.min(jobs, files.length);
console.log(`running ${files.length} suites${shard ? ` (shard ${shard} of ${picked.length})` : ''} with ${workers} workers${skips.length ? `, skipped on request: ${skips.join(', ')}` : ''}`);
const lost = [];
let finished = 0;
await runPool(files, jobs, (r) => {
  if (stopping) {
    return;
  }
  finished += 1;
  report(r);
  if (isFailure(r)) {
    lost.push(r);
  }
});
for (const first of lost) {
  if (!args.includes('--retry') || workers === 1 || stopping) {
    failed.push(first.file);
    excerpt(first);
    continue;
  }
  console.log(`retrying ${first.file} alone after it failed under load:`);
  excerpt(first);
  const second = await runSuite(first.file);
  report(second);
  if (isFailure(second)) {
    failed.push(second.file);
    excerpt(second);
  } else {
    flaky.push(second.file);
  }
}
failed.sort();
if (flaky.length) {
  console.log(`${flaky.length} suites failed under load and passed alone: ${flaky.join(', ')}`);
}
if (stopping) {
  console.log(`interrupted after ${finished} of ${files.length} suites finished, ${failed.length} of them failed; the rest did not finish`);
  process.exitCode = 130;
} else {
  console.log(failed.length ? `${failed.length} of ${files.length} suites failed: ${failed.join(', ')}` : `${files.length} suites passed`);
  process.exitCode = failed.length ? 1 : 0;
}
