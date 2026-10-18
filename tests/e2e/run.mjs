import { spawnSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { allSitesDir, distDir, repoDir } from './paths.mjs';

const suitesDir = new URL('./suites/', import.meta.url).pathname;
const outDir = new URL('./out/', import.meta.url).pathname;
const args = process.argv.slice(2);
const names = args.filter((a) => !a.startsWith('--'));
const timeout = 240_000;

/**
 * Copy dist with the every-site and optional grants a real user gives through prompts.
 */
async function prepareAllSites () {
  await rm(allSitesDir, { recursive: true, force: true });
  await cp(distDir, allSitesDir, { recursive: true });
  const manifest = JSON.parse(await readFile(`${allSitesDir}/manifest.json`, 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  manifest.permissions = [...new Set([...manifest.permissions, ...(manifest.optional_permissions ?? [])])];
  delete manifest.optional_permissions;
  await writeFile(`${allSitesDir}/manifest.json`, JSON.stringify(manifest, null, 2));
}

/**
 * Run one suite and count its PASS and FAIL lines.
 *
 * @param {string} file - Suite file name.
 * @returns {{ file: string, pass: number, fail: number, exit: string, output: string }}
 */
function runSuite (file) {
  const result = spawnSync(process.execPath, [`${suitesDir}${file}`], { cwd: outDir, encoding: 'utf8', timeout });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const lines = output.split('\n');
  return {
    file,
    pass: lines.filter((l) => l.startsWith('PASS')).length,
    fail: lines.filter((l) => l.startsWith('FAIL')).length,
    exit: result.error?.code === 'ETIMEDOUT' ? 'timeout' : String(result.status),
    output,
  };
}

if (!args.includes('--no-build')) {
  const build = spawnSync(process.execPath, ['build.mjs'], { cwd: repoDir, stdio: 'inherit' });
  if (build.status !== 0) process.exit(build.status ?? 1);
}
await prepareAllSites();
await mkdir(outDir, { recursive: true });

const files = (await readdir(suitesDir)).filter((f) => f.endsWith('.mjs') && (!names.length || names.includes(f.replace(/\.mjs$/, '')))).sort();
const failed = [];
for (const file of files) {
  const r = runSuite(file);
  console.log(`${r.file} pass=${r.pass} fail=${r.fail} exit=${r.exit}`);
  if (r.fail || r.exit !== '0' || !r.pass) {
    failed.push(r.file);
    console.log(r.output.split('\n').filter((l) => !l.startsWith('PASS')).slice(-20).join('\n'));
  }
}
console.log(failed.length ? `${failed.length} of ${files.length} suites failed: ${failed.join(', ')}` : `${files.length} suites passed`);
process.exit(failed.length ? 1 : 0);
