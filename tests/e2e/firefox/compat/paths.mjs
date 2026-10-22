import { fileURLToPath } from 'node:url';
import { BROWSERS, browserName, extDir } from '../harness.mjs';
import { launchPersistentContext } from './browser.mjs';

export const chromium = Object.freeze({ launchPersistentContext, executablePath: () => BROWSERS[browserName] });
export const repoDir = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
export const srcDir = `${repoDir}/src`;
export const distDir = `${repoDir}/dist-firefox`;
export const allSitesDir = extDir;
export const fixturesDir = `${repoDir}/tests/e2e/fixtures`;
export const chromePath = BROWSERS[browserName];
export { extDir };
