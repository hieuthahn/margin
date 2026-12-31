import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium as playwrightChromium } from 'playwright-core';
import { deliverPanelTokens } from './panel-token-delivery.mjs';

/**
 * Throw when a browser is about to load an extension folder nobody built, instead of waiting 30 s for its service worker.
 * @param {string[]} [args] - Browser arguments.
 */
export function requireExtension (args = []) {
  const flag = '--load-extension=';
  const dir = args.find((arg) => arg.startsWith(flag))?.slice(flag.length);
  if (dir !== undefined && !existsSync(`${dir}/manifest.json`)) {
    throw new Error(`no built extension at ${dir}. Run the suite through "node tests/e2e/run.mjs <suite>", which builds it.`);
  }
}

/** Playwright's Chromium, whose contexts hand a panel framed by a test the token in its address, as the overlay does by message. */
export const chromium = Object.freeze({
  executablePath: () => playwrightChromium.executablePath(),
  launch: (options) => playwrightChromium.launch(options),
  connectOverCDP: (...args) => playwrightChromium.connectOverCDP(...args),
  launchPersistentContext: async (userDataDir, options) => {
    requireExtension(options?.args);
    const context = await playwrightChromium.launchPersistentContext(userDataDir, options);
    await context.addInitScript({ content: deliverPanelTokens });

    return context;
  },
});
export const repoDir = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
export const srcDir = `${repoDir}/src`;
export const distDir = `${repoDir}/dist`;
export const allSitesDir = fileURLToPath(new URL('./.dist-allsites', import.meta.url));
export const fixturesDir = fileURLToPath(new URL('./fixtures', import.meta.url));
export const chromePath = process.env.MARGIN_CHROME || chromium.executablePath();
