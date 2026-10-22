import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { BROWSERS } from './harness.mjs';
import { prepareExtension } from './prepare.mjs';

const suitesDir = new URL('./suites/', import.meta.url).pathname;
const args = process.argv.slice(2);
const names = args.filter((arg) => !arg.startsWith('--'));
const picked = args.find((arg) => arg.startsWith('--browser='))?.split('=')[1];
const browsers = Object.keys(BROWSERS).filter((name) => (!picked || picked === name) && existsSync(BROWSERS[name]));

await prepareExtension({ build: !args.includes('--no-build') });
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
