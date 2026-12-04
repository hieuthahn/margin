import { readFile } from 'node:fs/promises';
import { setup, ok } from '../harness.mjs';
import { distDir, repoDir } from '../paths.mjs';

const { context, sw, server } = await setup({ extPath: distDir });
const manifest = await sw.evaluate(() => chrome.runtime.getManifest());
ok('the extension cannot be enabled in incognito, where Web Locks would not guard the shared storage', manifest.incognito === 'not_allowed', String(manifest.incognito));
const firefoxPackager = await readFile(`${repoDir}/package-firefox.mjs`, 'utf8');
ok('the Firefox package keeps the incognito key it copies from the Chrome manifest', /\.\.\.rest,/.test(firefoxPackager) && !/incognito/.test(firefoxPackager));
await context.close(); server.close();
