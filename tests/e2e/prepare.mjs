import { spawnSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { allSitesDir, distDir, repoDir } from './paths.mjs';

/**
 * Build dist, exiting the process when the build fails.
 */
export function buildExtension () {
  const build = spawnSync(process.execPath, ['build.mjs'], { cwd: repoDir, stdio: 'inherit' });
  if (build.status !== 0) {
    process.exit(build.status ?? 1);
  }
}

/**
 * Copy dist with the every-site and optional grants a real user gives through prompts.
 */
export async function prepareAllSites () {
  await rm(allSitesDir, { recursive: true, force: true });
  await cp(distDir, allSitesDir, { recursive: true });
  const manifest = JSON.parse(await readFile(`${allSitesDir}/manifest.json`, 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  manifest.permissions = [...new Set([...manifest.permissions, ...(manifest.optional_permissions ?? [])])];
  delete manifest.optional_permissions;
  await writeFile(`${allSitesDir}/manifest.json`, JSON.stringify(manifest, null, 2));
}
