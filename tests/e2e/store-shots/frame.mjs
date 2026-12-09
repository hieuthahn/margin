import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromePath, chromium } from '../paths.mjs';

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
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: lang === 'vi' ? 'vi-VN' : 'en-US' });
    await page.goto(framePage);
    const icon = `data:image/png;base64,${(await readFile(new URL('../../../src/icons/icon-128.png', import.meta.url))).toString('base64')}`;
    for (const shot of shots) {
      const raw = `${rawDir}/${lang}/${shot.name}.png`;
      if (!existsSync(raw)) {
        continue;
      }
      const image = `data:image/png;base64,${(await readFile(raw)).toString('base64')}`;
      const site = shot[lang];
      const skill = site.skill ?? shot.skill;
      const label = [skill && `/${skill}`, new URL(site.url).hostname.replace(/^www\./, '')].filter(Boolean).join('\n');
      await page.evaluate(({ headline, subline, notes, label, image, icon, lang }) => {
        document.documentElement.lang = lang;
        document.getElementById('headline').textContent = headline;
        document.getElementById('subline').textContent = subline;
        document.getElementById('label').textContent = label;
        document.getElementById('shot').src = image;
        document.getElementById('icon').src = icon;
        window.drawNotes(notes);

        return Promise.all([document.fonts.ready, ...[...document.images].map((img) => img.decode())]);
      }, { headline: site.headline, subline: site.subline, notes: site.notes, label, image, icon, lang });
      await page.screenshot({ path: `${outDir}/${shot.name}.png`, omitBackground: false });
      console.log(shot.name, lang, 'framed');
    }
  } finally {
    await browser.close();
  }
}
