import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromePath, chromium, repoDir } from './paths.mjs';

const browser = await chromium.launch({ executablePath: chromePath, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 440, height: 280 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(`${repoDir}/tests/e2e/store-shots/tile.html`).href);
  const icon = `data:image/png;base64,${(await readFile(`${repoDir}/src/icons/icon-128.png`)).toString('base64')}`;
  await page.evaluate((src) => {
    const image = document.getElementById('icon');
    image.src = src;

    return image.decode();
  }, icon);
  await page.screenshot({ path: `${repoDir}/docs/store/promo-small.png` });
} finally {
  await browser.close();
}
