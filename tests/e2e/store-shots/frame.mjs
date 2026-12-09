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
      const meta = JSON.parse(await readFile(raw.replace(/\.png$/, '.json'), 'utf8'));
      const notes = site.notes
        .map((note, index) => ({ text: note.text, y: meta.anchors[index] }))
        .filter((note, index, all) => note.y !== null && note.y < meta.thread.bottom - 40 && (index === 0 || all[index - 1].y === null || note.y - all[index - 1].y > 64));
      const panelRight = meta.panel.left + meta.panel.width;
      const skill = site.skill ?? shot.skill;
      const label = [skill && `/${skill}`, new URL(site.url).hostname.replace(/^www\./, '')].filter(Boolean).join('\n');
      await page.evaluate(({ headline, subline, notes, panelRight, label, image, icon, lang }) => {
        document.documentElement.lang = lang;
        const title = document.getElementById('headline');
        title.textContent = headline;
        title.style.fontSize = '';
        for (let size = 44; size > 34 && title.getBoundingClientRect().height > size * 1.3; size--) {
          title.style.fontSize = `${size - 1}px`;
        }
        document.getElementById('subline').textContent = subline;
        document.getElementById('label').textContent = label;
        document.getElementById('shot').src = image;
        document.getElementById('icon').src = icon;
        window.drawNotes(notes, panelRight);

        return Promise.all([document.fonts.ready, ...[...document.images].map((img) => img.decode())]);
      }, { headline: site.headline, subline: site.subline, notes, panelRight, label, image, icon, lang });
      await page.screenshot({ path: `${outDir}/${shot.name}.png`, omitBackground: false });
      console.log(shot.name, lang, 'framed');
    }
  } finally {
    await browser.close();
  }
}
