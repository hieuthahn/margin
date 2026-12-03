import { spawn } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { buildExtension, prepareAllSites } from './prepare.mjs';

const suitesDir = new URL('./suites/', import.meta.url).pathname;
const outDir = new URL('./out/', import.meta.url).pathname;
const args = process.argv.slice(2);
const timeout = 240_000;
const maxDefaultJobs = 4;

/**
 * Read the worker count from `--jobs N`, `--jobs=N` or MARGIN_E2E_JOBS, else from the CPU count.
 *
 * @returns {{ jobs: number, names: string[] }}
 */
function parseArgs () {
  const names = [];
  let requested = process.env.MARGIN_E2E_JOBS;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--jobs') {
      requested = args[i + 1];
      i += 1;
    } else if (args[i].startsWith('--jobs=')) {
      requested = args[i].slice('--jobs='.length);
    } else if (!args[i].startsWith('--')) {
      names.push(args[i]);
    }
  }
  const parsed = Number.parseInt(requested ?? '', 10);
  const fallback = Math.min(maxDefaultJobs, Math.max(1, Math.floor(availableParallelism() / 2)));
  return { jobs: parsed > 0 ? parsed : fallback, names };
}

/**
 * Run one suite and count its PASS and FAIL lines.
 *
 * @param {string} file - Suite file name.
 * @returns {Promise<{ file: string, pass: number, fail: number, exit: string, output: string }>}
 */
function runSuite (file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`${suitesDir}${file}`], { cwd: outDir, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeout);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('close', (status) => {
      clearTimeout(timer);
      const output = Buffer.concat(chunks).toString('utf8');
      const lines = output.split('\n');
      resolve({
        file,
        pass: lines.filter((l) => l.startsWith('PASS')).length,
        fail: lines.filter((l) => l.startsWith('FAIL')).length,
        exit: timedOut ? 'timeout' : String(status),
        output,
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
    for (let file = queue.shift(); file; file = queue.shift()) {
      onResult(await runSuite(file));
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, worker));
}

const { jobs, names } = parseArgs();
if (!args.includes('--no-build')) {
  buildExtension();
}
await prepareAllSites();
await mkdir(outDir, { recursive: true });

const files = (await readdir(suitesDir)).filter((f) => f.endsWith('.mjs') && (!names.length || names.includes(f.replace(/\.mjs$/, '')))).sort();
const failed = [];
const flaky = [];
const isFailure = (r) => r.fail || r.exit !== '0' || !r.pass;
const excerpt = (r) => console.log(r.output.split('\n').filter((l) => !l.startsWith('PASS')).slice(-20).join('\n'));
const report = (r) => console.log(`${r.file} pass=${r.pass} fail=${r.fail} exit=${r.exit}`);
console.log(`running ${files.length} suites with ${Math.min(jobs, files.length)} workers`);
const lost = [];
await runPool(files, jobs, (r) => {
  report(r);
  if (isFailure(r)) {
    lost.push(r);
  }
});
for (const first of lost) {
  if (args.includes('--no-retry')) {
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
console.log(failed.length ? `${failed.length} of ${files.length} suites failed: ${failed.join(', ')}` : `${files.length} suites passed`);
process.exit(failed.length ? 1 : 0);
