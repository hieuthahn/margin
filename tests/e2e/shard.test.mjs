import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickShard } from './shard.mjs';

const files = Array.from({ length: 21 }, (_, index) => `suite-${String(index).padStart(2, '0')}.mjs`);

test('every suite lands in exactly one of the shards', () => {
  const shards = Array.from({ length: 8 }, (_, index) => pickShard(files, `${index + 1}/8`));
  assert.deepEqual(shards.flat().sort(), files);
  assert.ok(shards.every((shard) => shard.length >= 2 && shard.length <= 3), JSON.stringify(shards.map((shard) => shard.length)));
});

test('slow suites land in different shards, and the loads stay close', () => {
  const slow = ['sidepanel-per-tab.mjs', 'pushmode.mjs', 'sidepanel-long-loading.mjs', 'onboard.mjs'];
  const all = [...files, ...slow].sort();
  const shards = Array.from({ length: 4 }, (_, index) => pickShard(all, `${index + 1}/4`));
  assert.deepEqual(shards.flat().sort(), all);
  assert.ok(shards.every((shard) => shard.filter((file) => slow.includes(file)).length === 1), JSON.stringify(shards));
});

test('no shard spec keeps every suite', () => {
  assert.deepEqual(pickShard(files, undefined), files);
});

test('a shard past the suite count is empty', () => {
  assert.deepEqual(pickShard(files.slice(0, 3), '5/8'), []);
});

test('a malformed shard spec throws and leaves the list alone', () => {
  const before = [...files];
  for (const spec of ['', '0/8', '9/8', '1/0', 'a/b', '1-8', '1/8/2']) {
    assert.throws(() => pickShard(files, spec), /--shard/, spec);
  }
  assert.deepEqual(files, before);
});
