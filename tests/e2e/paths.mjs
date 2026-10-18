import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export { chromium };
export const repoDir = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
export const srcDir = `${repoDir}/src`;
export const distDir = `${repoDir}/dist`;
export const allSitesDir = fileURLToPath(new URL('./.dist-allsites', import.meta.url));
export const fixturesDir = fileURLToPath(new URL('./fixtures', import.meta.url));
export const chromePath = process.env.MARGIN_CHROME || chromium.executablePath();
