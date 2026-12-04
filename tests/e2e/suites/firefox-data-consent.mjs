import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { ok } from '../harness.mjs';
import { repoDir } from '../paths.mjs';

execFileSync(process.execPath, ['package-firefox.mjs', '--no-zip'], { cwd: repoDir, stdio: 'ignore' });
const firefox = JSON.parse(await readFile(`${repoDir}/dist-firefox/manifest.json`, 'utf8'));
const required = firefox.browser_specific_settings?.gecko?.data_collection_permissions?.required ?? [];
ok('the Firefox package declares that it sends page content to the AI provider', required.includes('websiteContent'), JSON.stringify(required));
ok('the Firefox package does not claim it transmits no data', !required.includes('none'), JSON.stringify(required));
