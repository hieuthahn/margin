import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromePath, chromium, repoDir } from './paths.mjs';

const tiles = [
  { page: 'tile.html', out: 'promo-small.png', width: 440, height: 280 },
  { page: 'marquee.html', out: 'promo-marquee.png', width: 1400, height: 560 },
];

const dataUrl = async (path) => `data:image/png;base64,${(await readFile(path)).toString('base64')}`;
const icon = await dataUrl(`${repoDir}/src/icons/icon-128.png`);
const shot = await dataUrl(`${repoDir}/tests/e2e/out/store-raw/en/2-github.png`);

const browser = await chromium.launch({ executablePath: chromePath, headless: true });
try {
  for (const tile of tiles) {
    const page = await browser.newPage({ viewport: { width: tile.width, height: tile.height }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(`${repoDir}/tests/e2e/store-shots/${tile.page}`).href);
    await page.evaluate(([iconSrc, shotSrc]) => {
      document.getElementById('icon').src = iconSrc;
      const capture = document.getElementById('shot');
      if (capture) {
        capture.src = shotSrc;
      }

      return Promise.all([document.fonts.ready, ...[...document.images].map((img) => img.decode())]);
    }, [icon, shot]);
    await page.screenshot({ path: `${repoDir}/docs/store/${tile.out}` });
    await page.close();
  }
} finally {
  await browser.close();
}
