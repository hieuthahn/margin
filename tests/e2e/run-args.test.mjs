import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './run-args.mjs';

const runner = fileURLToPath(new URL('./run.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [runner, ...args], { encoding: 'utf8', timeout: 20_000 });

test('no argument runs every suite with four workers after a build', () => {
  assert.deepEqual(parseArgs([]), { jobs: 4, names: [], skips: [], shard: undefined, build: true, retry: false, help: false });
});

test('every known option is read', () => {
  assert.deepEqual(
    parseArgs(['pagechip', '--jobs', '2', '--skip', 'tools', '--skip', 'motionpolish', '--shard', '3/8', '--no-build', '--retry']),
    { jobs: 2, names: ['pagechip'], skips: ['tools', 'motionpolish'], shard: '3/8', build: false, retry: true, help: false },
  );
  assert.equal(parseArgs(['--jobs=7', '--shard=1/2']).jobs, 7);
  assert.equal(parseArgs(['--jobs=7', '--shard=1/2']).shard, '1/2');
});

test('the environment sets the worker count and --jobs wins over it', () => {
  assert.equal(parseArgs([], '1').jobs, 1);
  assert.equal(parseArgs(['--jobs', '3'], '1').jobs, 3);
});

test('a wrong worker count throws', () => {
  for (const args of [['--jobs'], ['--jobs', '0'], ['--jobs', '--retry'], ['--jobs=x']]) {
    assert.throws(() => parseArgs(args), /--jobs needs/, args.join(' '));
  }
  assert.throws(() => parseArgs([], ''), /--jobs needs/);
});

test('an unknown option throws and is named', () => {
  for (const option of ['--nobuild', '--skip=tools', '--browser=zen', '-x']) {
    assert.throws(() => parseArgs(['pagechip', option]), new RegExp(`unknown option ${option}`), option);
  }
});

test('the runner prints its usage for --help and starts nothing', () => {
  for (const option of ['--help', '-h']) {
    const { status, stdout, stderr } = run(option);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^Usage: /);
    assert.doesNotMatch(stdout, /running/);
  }
});

test('the runner refuses an unknown option with exit 2 and starts nothing', () => {
  const { status, stdout, stderr } = run('--nobuild');
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /unknown option --nobuild/);
});
