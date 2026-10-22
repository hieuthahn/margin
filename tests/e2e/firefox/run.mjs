import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { repoDir } from '../paths.mjs';
import { BROWSERS, extDir } from './harness.mjs';

const suitesDir = new URL('./suites/', import.meta.url).pathname;
const args = process.argv.slice(2);
const names = args.filter((arg) => !arg.startsWith('--'));
const picked = args.find((arg) => arg.startsWith('--browser='))?.split('=')[1];
const browsers = Object.keys(BROWSERS).filter((name) => (!picked || picked === name) && existsSync(BROWSERS[name]));

/**
 * Build the Firefox package and grant it every site, as a person does once through the prompts.
 */
async function prepareExtension () {
  if (!args.includes('--no-build')) {
    const build = spawnSync(process.execPath, ['package-firefox.mjs', '--no-zip'], { cwd: repoDir, stdio: 'inherit' });
    if (build.status !== 0) {
      process.exit(build.status ?? 1);
    }
  }
  await rm(extDir, { recursive: true, force: true });
  await cp(`${repoDir}/dist-firefox`, extDir, { recursive: true });
  const manifest = JSON.parse(await readFile(`${extDir}/manifest.json`, 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  await writeFile(`${extDir}/manifest.json`, JSON.stringify(manifest, null, 2));
}

await prepareExtension();
const files = (await readdir(suitesDir)).filter((file) => file.endsWith('.mjs') && (!names.length || names.includes(file.replace(/\.mjs$/, '')))).sort();
const failed = [];
for (const browser of browsers) {
  for (const file of files) {
    const result = spawnSync(process.execPath, [`${suitesDir}${file}`], { encoding: 'utf8', timeout: 240_000, env: { ...process.env, MARGIN_FIREFOX: browser } });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    const lines = output.split('\n');
    const pass = lines.filter((line) => line.startsWith('PASS')).length;
    const fail = lines.filter((line) => line.startsWith('FAIL')).length;
    const exit = result.error?.code === 'ETIMEDOUT' ? 'timeout' : String(result.status);
    console.log(`${browser} ${file} pass=${pass} fail=${fail} exit=${exit}`);
    if (fail || exit !== '0' || !pass) {
      failed.push(`${browser}/${file}`);
      console.log(lines.filter((line) => !line.startsWith('PASS')).slice(-20).join('\n'));
    }
  }
}
const total = browsers.length * files.length;
console.log(failed.length ? `${failed.length} of ${total} runs failed: ${failed.join(', ')}` : `${total} runs passed on ${browsers.join(', ')}`);
process.exit(failed.length || !total ? 1 : 0);
