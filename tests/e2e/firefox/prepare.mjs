import { spawnSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { repoDir } from '../paths.mjs';
import { extDir } from './harness.mjs';

/**
 * Build the Firefox package and grant it every site, as a person does once through the prompts.
 * @param {{ build?: boolean }} [options]
 */
export async function prepareExtension ({ build = true } = {}) {
  if (build) {
    const result = spawnSync(process.execPath, ['package-firefox.mjs', '--no-zip'], { cwd: repoDir, stdio: 'inherit' });
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
  }
  await rm(extDir, { recursive: true, force: true });
  await cp(`${repoDir}/dist-firefox`, extDir, { recursive: true });
  const manifest = JSON.parse(await readFile(`${extDir}/manifest.json`, 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  await writeFile(`${extDir}/manifest.json`, JSON.stringify(manifest, null, 2));
}
