import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromePath, chromium, repoDir } from './paths.mjs';

const tiles = [
  { page: 'tile.html', out: 'promo-small.png', width: 440, height: 280 },
  { page: 'marquee.html', out: 'promo-marquee.png', width: 1400, height: 560 },
];

const dataUrl = async (path) => `data:image/png;base64,${(await readFile(path)).toString('base64')}`;
const icon = await dataUrl(`${repoDir}/src/icons/icon-128.png`);
const shot = await dataUrl(`${repoDir}/docs/store/en/2-github.png`);

const browser = await chromium.launch({ executablePath: chromePath, headless: true });
try {
  for (const tile of tiles) {
    const page = await browser.newPage({ viewport: { width: tile.width, height: tile.height }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(`${repoDir}/tests/e2e/store-shots/${tile.page}`).href);
    await page.evaluate(([iconSrc, shotSrc]) => {
      const image = document.getElementById('icon');
      image.src = iconSrc;
      const panel = document.getElementById('shot');
      if (panel) {
        panel.style.backgroundImage = `url("${shotSrc}")`;
      }

      return image.decode();
    }, [icon, shot]);
    await page.screenshot({ path: `${repoDir}/docs/store/${tile.out}` });
    await page.close();
  }
} finally {
  await browser.close();
}
