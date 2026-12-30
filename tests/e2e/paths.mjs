import { fileURLToPath } from 'node:url';
import { chromium as playwrightChromium } from 'playwright-core';
import { deliverPanelTokens } from './panel-token-delivery.mjs';

/** Playwright's Chromium, whose contexts hand a panel framed by a test the token in its address, as the overlay does by message. */
export const chromium = Object.freeze({
  executablePath: () => playwrightChromium.executablePath(),
  launch: (options) => playwrightChromium.launch(options),
  connectOverCDP: (...args) => playwrightChromium.connectOverCDP(...args),
  launchPersistentContext: async (...args) => {
    const context = await playwrightChromium.launchPersistentContext(...args);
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
