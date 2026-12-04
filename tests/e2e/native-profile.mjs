import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { ext } from './harness.mjs';
import { repoDir } from './paths.mjs';

/**
 * Find a command on PATH, or return an empty string.
 *
 * @param {string} name - Command name.
 * @returns {string}
 */
function which (name) {
  try {
    return execFileSync('/usr/bin/which', [name], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

/**
 * Create a browser profile whose NativeMessagingHosts folder points at the repo's native host.
 *
 * @param {{ home?: string }} [options] - `home` runs the host with that HOME instead of the user's.
 * @returns {Promise<string>} Profile directory.
 */
export async function nativeHostProfile ({ home } = {}) {
  const dir = await mkdtemp(`${tmpdir()}/margin-e2e-`);
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  const script = `${dir}/margin-host`;
  await writeFile(script, [
    '#!/bin/bash',
    `export PATH=${JSON.stringify(`${dirname(process.execPath)}:${process.env.PATH}`)}`,
    `export MARGIN_CLAUDE_BIN=${JSON.stringify(which('claude'))}`,
    `export MARGIN_CODEX_BIN=${JSON.stringify(which('codex'))}`,
    'export MARGIN_APPROVE_ALL=1',
    ...home ? [`export HOME=${JSON.stringify(home)}`] : [],
    `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${repoDir}/native-host/host.mjs`)}`,
    '',
  ].join('\n'));
  await chmod(script, 0o755);
  await mkdir(`${dir}/NativeMessagingHosts`);
  await writeFile(`${dir}/NativeMessagingHosts/dev.margin.host.json`, JSON.stringify({ name: 'dev.margin.host', description: 'Margin e2e', path: script, type: 'stdio', allowed_origins: [`chrome-extension://${ext}/`] }));
  return dir;
}
