import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromePath, chromium, srcDir } from '../paths.mjs';

const framePage = pathToFileURL(new URL('./frame.html', import.meta.url).pathname).href;

/**
 * Put each captured browser view under its headline and save the 1280x800 store image.
 * @param {Array<import('./shots.mjs').Shot>} shots
 * @param {'en' | 'vi'} lang
 * @param {string} rawDir
 * @param {string} outDir
 */
export async function frameAll (shots, lang, rawDir, outDir) {
  await mkdir(outDir, { recursive: true });
  const logo = `data:image/svg+xml;base64,${(await readFile(`${srcDir}/icons/logo.svg`)).toString('base64')}`;
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: lang === 'vi' ? 'vi-VN' : 'en-US' });
    await page.goto(framePage);
    for (const shot of shots) {
      const raw = `${rawDir}/${lang}/${shot.name}.png`;
      if (!existsSync(raw)) {
        continue;
      }
      const image = `data:image/png;base64,${(await readFile(raw)).toString('base64')}`;
      await page.evaluate(({ headline, subline, image, logo, lang }) => {
        document.documentElement.lang = lang;
        document.getElementById('headline').textContent = headline;
        document.getElementById('subline').textContent = subline;
        document.getElementById('logo').src = logo;
        document.getElementById('shot').src = image;

        return Promise.all([...document.images].map((img) => img.decode()));
      }, { headline: shot.headline[lang], subline: shot.subline[lang], image, logo, lang });
      await page.screenshot({ path: `${outDir}/${shot.name}.png`, omitBackground: false });
      console.log(shot.name, lang, 'framed');
    }
  } finally {
    await browser.close();
  }
}
