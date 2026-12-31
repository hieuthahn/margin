import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { requireExtension } from './paths.mjs';

test('a missing extension build is named at once, with the command that makes it', () => {
  const missing = join(tmpdir(), 'margin-no-such-build');
  assert.throws(() => requireExtension([`--load-extension=${missing}`]), (error) => error.message.includes(missing) && error.message.includes('tests/e2e/run.mjs'));
});

test('a folder without a manifest counts as missing, and one with it passes', async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'margin-ext-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  assert.throws(() => requireExtension([`--load-extension=${dir}`]), /no built extension/);
  await writeFile(join(dir, 'manifest.json'), '{}');
  requireExtension(['--lang=vi-VN', `--load-extension=${dir}`]);
});

test('a browser started without an extension passes', () => {
  requireExtension(['--lang=vi-VN']);
  requireExtension(undefined);
});
