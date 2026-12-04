import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setup, ok } from '../harness.mjs';
import { distDir, repoDir } from '../paths.mjs';

const { context, sw, server } = await setup({ extPath: distDir });
const manifest = await sw.evaluate(() => chrome.runtime.getManifest());
ok('the extension cannot be enabled in incognito, where Web Locks would not guard the shared storage', manifest.incognito === 'not_allowed', String(manifest.incognito));
execFileSync(process.execPath, ['package-firefox.mjs', '--no-zip'], { cwd: repoDir, stdio: 'ignore' });
const firefox = JSON.parse(await readFile(`${repoDir}/dist-firefox/manifest.json`, 'utf8'));
ok('the Firefox package keeps the extension out of private windows too', firefox.incognito === 'not_allowed', String(firefox.incognito));
await context.close(); server.close();
