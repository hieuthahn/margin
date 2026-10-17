import { execFileSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';

const stage = 'package.tmp';

execFileSync('node', ['build.mjs'], { stdio: 'inherit' });
await rm(stage, { recursive: true, force: true });
await cp('dist', stage, { recursive: true });
const manifest = JSON.parse(await readFile(`${stage}/manifest.json`, 'utf8'));
// The Chrome Web Store rejects uploads whose manifest carries `key`; the store assigns its own ID.
delete manifest.key;
await writeFile(`${stage}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
const archive = `margin-${manifest.version}.zip`;
await rm(archive, { force: true });
execFileSync('zip', ['-qrX', `../${archive}`, '.'], { cwd: stage, stdio: 'inherit' });
await rm(stage, { recursive: true, force: true });
console.log(`${archive} ready for the Chrome Web Store`);
